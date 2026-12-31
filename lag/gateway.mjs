import { randomUUID } from 'node:crypto'
import { on, once } from 'node:events'
import { request, STATUS_CODES } from 'node:http'
import { createServer } from 'node:https'
import { isIPv4 } from 'node:net'
import { authorize, chatRequest, parseJSON, publicResponse, RequestError, requireThat,
  streamFrame, streamText } from './contract.mjs'

const loopback = '127.0.0.1'
const responseLimit = 256 * 1024
const requestTimeout = 10_000

// The stream flag is unknown until the whole POST arrives. Bound this wait for
// both modes without destroying the socket needed to send a JSON rejection.
async function* upload(req, deadline, uploads) {
  const controller = new AbortController()
  const socket = req.socket
  uploads.set(socket, controller)
  const timer = setTimeout(() => controller.abort(), Math.max(1, Math.ceil(deadline - performance.now())))
  try {
    for await (const [chunk] of on(req, 'data', { signal: controller.signal, close: ['end', 'close'] })) {
      yield chunk
    }
    requireThat(req.complete, null, 'client_disconnected')
    requireThat(performance.now() < deadline, 504, 'upstream_timeout')
  } catch (error) {
    if (controller.signal.aborted) throw new RequestError(504, 'upstream_timeout')
    throw error
  } finally {
    clearTimeout(timer)
    if (uploads.get(socket) === controller) uploads.delete(socket)
  }
}

async function receive(stream, limit, upstream = false) {
  const chunks = []
  let size = 0
  for await (const chunk of stream) {
    size += chunk.length
    if (size > limit) {
      throw upstream ? new RequestError(502, 'invalid_upstream') : new RequestError(429, 'input_limit')
    }
    chunks.push(chunk)
  }
  return Buffer.concat(chunks)
}

function responseHeaders(event, type) {
  return { 'Content-Type': type, 'Cache-Control': 'no-store',
    'X-Request-Id': event.requestId, Connection: 'close' }
}

// Charge upload, pending audit, forwarding and downstream pressure to one
// deadline. Check synchronously too, since registry writes block the event loop.
function streaming(res, event, deadline) {
  const controller = new AbortController()
  const { signal } = controller
  const timeout = () => {
    controller.abort(new RequestError(504, 'upstream_timeout'))
    if (res.writableEnded && !res.writableFinished) res.destroy()
  }
  const disconnected = () => {
    if (!res.writableFinished) controller.abort(new RequestError(null, 'client_disconnected'))
  }
  const timer = setTimeout(timeout, Math.max(1, Math.ceil(deadline - performance.now())))
  res.once('close', disconnected)
  res.once('error', disconnected)
  function check() {
    if (res.destroyed || res.socket?.destroyed) disconnected()
    if (performance.now() >= deadline) timeout()
    signal.throwIfAborted()
  }

  return {
    signal, check,
    async relay(incoming, requestedTokens) {
      // An upstream reset must also break a wait for a slow client's drain.
      incoming.once('aborted', () => controller.abort(new RequestError(502, 'upstream_unreachable')))
      // Keep the exact stop boundary until the actual ending is known.
      let terminal, reserved
      let remaining = responseLimit
      function reserveTerminal(reason) {
        terminal = streamFrame(event, undefined, reason) + 'data: [DONE]\n\n'
        reserved = Buffer.byteLength(terminal)
        requireThat(remaining >= reserved, 429, 'output_limit')
      }
      reserveTerminal('stop')
      for await (const content of streamText(incoming, event, requestedTokens, responseLimit, reserveTerminal)) {
        check()
        const frame = streamFrame(event, content)
        remaining -= Buffer.byteLength(frame)
        requireThat(remaining >= reserved, 429, 'output_limit')
        if (!res.headersSent) res.writeHead(200, responseHeaders(event, 'text/event-stream'))
        if (!res.write(frame)) await once(res, 'drain', { signal })
      }
      return terminal
    },
    dispose() {
      clearTimeout(timer)
      res.off('close', disconnected)
      res.off('error', disconnected)
    }
  }
}

async function forward(req, body, event, upstreamPort, timeoutMs, stream) {
  const signal = stream?.signal ?? AbortSignal.timeout(timeoutMs)
  const headers = { 'X-Request-Id': event.requestId }
  if (body) headers['Content-Type'] = 'application/json'
  // The target is a fixed loopback address. No redirects, client headers,
  // environment proxy, automatic retry, or fallback transport.
  const outgoing = request({ hostname: loopback, port: upstreamPort, path: req.url,
    method: req.method, headers, signal, agent: false })
  const closed = new Promise(resolve => outgoing.once('close', resolve))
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
    if (stream) return await stream.relay(incoming, body.max_tokens)
    return await receive(incoming, responseLimit, true)
  } catch (error) {
    if (error instanceof RequestError) throw error
    if (signal.aborted) throw stream ? signal.reason : new RequestError(504, 'upstream_timeout')
    if (stream && error.code === 'ECONNREFUSED') throw new RequestError(503, 'upstream_unavailable')
    throw new RequestError(502, 'upstream_unreachable')
  } finally {
    outgoing.destroy()
    await closed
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
  maxBytes = 16_384, timeoutMs = 60_000 }) {
  const binding = [host, client, port].every(value => value === undefined)
    ? { host: loopback, client: loopback, port: 0 }
    : lanBinding({ host, client, port })
  if (!key || !cert || !bounded(upstreamPort, 65_535) || !bounded(timeoutMs, 60_000) ||
      !bounded(maxBytes, 16_384) ||
      typeof model !== 'string' || !/^[a-zA-Z0-9][a-zA-Z0-9._-]{0,127}$/.test(model)) {
    throw new Error('Invalid gateway configuration')
  }
  let busy = false
  const uploads = new WeakMap()

  async function prepare(req, event, deadline) {
    let models = authorize(req, registry, event)
    const headers = req.headersDistinct
    requireThat(!headers.expect && !headers.upgrade && !headers['content-encoding'])
    const length = Number(req.headers['content-length'] ?? 0)
    let body
    if (event.route === 'chat') {
      requireThat(models.includes(model), 403, 'model_denied')
      requireThat(headers['content-type']?.length === 1 &&
        /^application\/json(?:\s*;\s*charset=utf-8)?$/i.test(req.headers['content-type']))
      requireThat(length <= maxBytes, 429, 'input_limit')
      const data = parseJSON(await receive(upload(req, deadline, uploads), maxBytes))
      // Access can change while the client sends the body.
      models = authorize(req, registry, event)
      if (data?.model === model) event.model = model
      body = chatRequest(data, model, models)
    } else {
      requireThat(!headers['transfer-encoding'] && length === 0)
    }

    return { body, models }
  }

  async function handle(req, res) {
    const start = performance.now()
    const deadline = start + timeoutMs
    const event = { requestId: randomUUID(), startedAt: Date.now(), callerId: null,
      route: null, model: null, forwarded: false, status: 200, result: 'ok' }
    let stream
    let acquired = false
    const closed = new Promise(resolve => res.once('close', resolve))
    function audit() {
      event.elapsedMs = Math.round(performance.now() - start)
      registry.record(event)
    }
    function json(data) {
      if (res.destroyed || res.socket?.destroyed) return
      res.writeHead(event.status, responseHeaders(event, 'application/json'))
      res.end(JSON.stringify(data))
    }
    try {
      const { body, models } = await prepare(req, event, Math.min(deadline, start + requestTimeout))
      if (body?.stream) stream = streaming(res, event, deadline)
      stream?.check()
      requireThat(!busy, 429, 'busy')
      acquired = true
      busy = true
      registry.record({ ...event, forwarded: true, status: null, result: 'pending' })
      stream?.check()
      event.forwarded = true
      const buffer = await forward(req, body, event, upstreamPort, timeoutMs, stream)
      if (stream) {
        stream.check()
        audit()
        stream.check()
        res.end(buffer)
        await closed
        stream.signal.throwIfAborted()
      } else {
        const response = publicResponse(buffer, event, models, model, body?.max_tokens)
        if (res.destroyed) throw new RequestError(null, 'client_disconnected')
        audit()
        json(response)
      }
    } catch (error) {
      if (req.aborted && !event.forwarded) error = new RequestError(null, 'client_disconnected')
      event.status = error instanceof RequestError ? error.status : 503
      event.result = error instanceof RequestError ? error.message : 'registry_unavailable'
      if (res.headersSent) {
        event.status = res.statusCode
        res.destroy()
      }
      try {
        audit()
      } catch {
        if (!res.headersSent) event.status = 503
        event.result = 'registry_unavailable'
      }
      if (!res.headersSent && event.status) json({ error: { code: event.result } })
    } finally {
      if (stream) {
        await closed
        stream.dispose()
      }
      if (acquired) busy = false
    }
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
    headersTimeout: 5000, requestTimeout, connectionsCheckingInterval: 1000 }, track)
  // Node's receive clock starts before dispatch. Whichever deadline expires
  // first, an admitted upload must use the same audited JSON timeout path.
  server.on('clientError', (error, socket) => {
    const timeout = error.code === 'ERR_HTTP_REQUEST_TIMEOUT'
    const controller = uploads.get(socket)
    if (timeout && controller) return controller.abort()

    // Installing clientError replaces Node's transport rejection. Never append
    // a second response or attempt HTTP on a failed TLS connection.
    if (socket.writable && !socket.bytesWritten && (timeout || error.code?.startsWith('HPE_'))) {
      const status = timeout ? 408 : error.code === 'HPE_HEADER_OVERFLOW' ? 431 :
        error.code === 'HPE_CHUNK_EXTENSIONS_OVERFLOW' ? 413 : 400
      socket.write('HTTP/1.1 ' + status + ' ' + STATUS_CODES[status] + '\r\nConnection: close\r\n\r\n')
    }
    socket.destroy()
  })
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
