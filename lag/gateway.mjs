import { randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { request } from 'node:http'
import { createServer } from 'node:https'
import { isIPv4 } from 'node:net'
import { authorize, chatRequest, parseJSON, publicResponse, RequestError, requireThat } from './contract.mjs'

const loopback = '127.0.0.1'
const responseLimit = 256 * 1024

async function receive(stream, limit, upstream = false) {
  const chunks = []
  let size = 0
  // Keep the client socket available for a bounded rejection on oversized input.
  for await (const chunk of stream.iterator({ destroyOnReturn: upstream })) {
    size += chunk.length
    if (size > limit) {
      throw upstream ? new RequestError(502, 'invalid_upstream') : new RequestError(429, 'input_limit')
    }
    chunks.push(chunk)
  }
  return Buffer.concat(chunks)
}

async function forward(req, body, event, upstreamPort, timeoutMs) {
  const signal = AbortSignal.timeout(timeoutMs)
  const headers = { 'X-Request-Id': event.requestId }
  if (body) headers['Content-Type'] = 'application/json'
  // The target is a fixed loopback address. No redirects, client headers,
  // environment proxy, automatic retry, or fallback transport.
  const outgoing = request({ hostname: loopback, port: upstreamPort, path: req.url,
    method: req.method, headers, signal, agent: false })
  try {
    const response = new Promise((resolve, reject) => {
      outgoing.once('response', resolve)
      outgoing.once('error', reject)
      outgoing.once('close', () => reject(new RequestError(502, 'upstream_unreachable')))
    })
    outgoing.end(body && JSON.stringify(body))
    const incoming = await response
    outgoing.on('error', () => incoming.destroy())
    requireThat(incoming.statusCode !== 503, 503, 'upstream_unavailable')
    requireThat(incoming.statusCode === 200, 502, 'upstream_error')
    return await receive(incoming, responseLimit, true)
  } catch (error) {
    if (signal.aborted) throw new RequestError(504, 'upstream_timeout')
    if (error instanceof RequestError) throw error
    throw new RequestError(502, 'upstream_unreachable')
  } finally {
    outgoing.destroy()
  }
}

function bounded(number, upper) {
  return Number.isSafeInteger(number) && number > 0 && number <= upper
}

function privateIPv4(address) {
  if (typeof address !== 'string' || !isIPv4(address)) return false
  const [a, b] = address.split('.').map(Number)
  return a === 10 || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168)
}

export function lanBinding({ host, client, port }) {
  if (!privateIPv4(host) || !privateIPv4(client) || host === client || port !== 8443) {
    throw new Error('Invalid LAN binding')
  }
  return { host, client, port }
}

// Only omission of all three LAN options selects the original offline listener.
// The caller owns the registry and closes it after awaiting gateway.close().
export async function startGateway({ registry, key, cert, upstreamPort, model, host, client, port,
  maxBytes = 16_384, maxTokens = 128, timeoutMs = 60_000 }) {
  const binding = [host, client, port].every(value => value === undefined)
    ? { host: loopback, client: loopback, port: 0 }
    : lanBinding({ host, client, port })
  if (!key || !cert || !bounded(upstreamPort, 65_535) || !bounded(timeoutMs, 60_000) ||
      !bounded(maxBytes, 16_384) || !bounded(maxTokens, 128) ||
      typeof model !== 'string' || !/^[a-zA-Z0-9][a-zA-Z0-9._-]{0,127}$/.test(model)) {
    throw new Error('Invalid gateway configuration')
  }
  let busy = false

  async function dispatch(req, event) {
    let models = authorize(req, registry, event)
    const headers = req.headersDistinct
    requireThat(!headers.expect && !headers.upgrade && !headers['content-encoding'])
    const length = Number(req.headers['content-length'] ?? 0)
    let body
    if (event.route === 'chat') {
      requireThat(headers['content-type']?.length === 1 &&
        /^application\/json(?:\s*;\s*charset=utf-8)?$/i.test(req.headers['content-type']))
      requireThat(length <= maxBytes, 429, 'input_limit')
      const data = parseJSON(await receive(req, maxBytes))
      // Access can change while the client sends the body.
      models = authorize(req, registry, event)
      if (data?.model === model) event.model = model
      body = chatRequest(data, model, models, maxTokens)
    } else {
      requireThat(!headers['transfer-encoding'] && length === 0)
    }

    requireThat(!busy, 429, 'busy')
    busy = true
    try {
      registry.record({ ...event, forwarded: true, status: null, result: 'pending' })
      event.forwarded = true
      const buffer = await forward(req, body, event, upstreamPort, timeoutMs)
      return publicResponse(buffer, event, models, model, body?.max_tokens)
    } finally {
      busy = false
    }
  }

  async function handle(req, res) {
    const start = performance.now()
    const event = { requestId: randomUUID(), startedAt: Date.now(), callerId: null,
      route: null, model: null, forwarded: false, status: 200, result: 'ok' }
    let response
    try {
      response = await dispatch(req, event)
    } catch (error) {
      event.status = error instanceof RequestError ? error.status : 503
      event.result = error instanceof RequestError ? error.message : 'registry_unavailable'
    }
    if (res.destroyed && event.status === 200) {
      event.status = null
      event.result = 'client_disconnected'
    }
    event.elapsedMs = Math.round(performance.now() - start)
    try {
      registry.record(event)
    } catch {
      event.status = 503
      event.result = 'registry_unavailable'
    }
    if (res.destroyed) return
    res.writeHead(event.status, {
      'Content-Type': 'application/json', 'Cache-Control': 'no-store',
      'X-Request-Id': event.requestId, Connection: 'close'
    })
    res.end(JSON.stringify(event.status === 200 ? response : { error: { code: event.result } }))
  }

  // A caller can disconnect before the bounded upstream exchange finishes.
  // Drain those final audit writes as well as the HTTP sockets on shutdown.
  const active = new Set()
  let closing = false
  function track(req, res) {
    if (closing || req.socket.remoteAddress !== binding.client) return req.socket.destroy()
    const task = handle(req, res)
    active.add(task)
    task.catch(() => res.destroy()).finally(() => active.delete(task))
  }
  const server = createServer({ key, cert, minVersion: 'TLSv1.2', handshakeTimeout: 5000,
    headersTimeout: 5000, requestTimeout: 10_000, connectionsCheckingInterval: 1000 }, track)
  // Decide from the TCP peer before the TLS handshake. Never trust proxy headers.
  server.prependListener('connection', socket => {
    if (closing || socket.remoteAddress !== binding.client) socket.destroy()
  })
  server.on('checkContinue', track)
  server.on('checkExpectation', track)
  server.maxConnections = 32
  server.listen({ host: binding.host, port: binding.port, exclusive: true })
  await once(server, 'listening')
  return {
    port: server.address().port,
    async close() {
      closing = true
      await new Promise((resolve, reject) => server.close(err => err ? reject(err) : resolve()))
      await Promise.allSettled(active)
    }
  }
}
