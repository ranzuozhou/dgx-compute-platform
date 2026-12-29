import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { once } from 'node:events'
import { Server } from 'node:https'
import { connect } from 'node:net'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { lanBinding, startGateway } from './gateway.mjs'
import { parseConfig } from './serve.mjs'

// Synthetic inputs only. An explicit LAN binding never reaches the OS.
const binding = { host: '10.20.30.40', client: '10.20.30.41', port: 8443 }
const config = { ...binding, upstreamPort: 8000, model: 'nemotron-3-super' }
const params = { ...config, key: [], cert: [] } // no authorized handshake in these socket tests

test('LAN config requires two distinct private IPv4 literals and the fixed service contract', () => {
  const parse = changes => parseConfig(JSON.stringify({ ...config, ...changes }))
  assert.deepEqual(parse({}), config)
  for (const host of ['10.0.0.1', '172.16.0.1', '172.31.255.254', '192.168.0.1']) {
    assert.equal(parse({ host }).host, host)
  }
  for (const address of [undefined, null, 1, '', '0.0.0.0', '*', '::', 'localhost', '127.0.0.1',
    '10.0.0.1/24', '10.0.0.01', '::ffff:10.0.0.1', '169.254.1.2', '172.15.0.1', '172.32.0.1',
    '192.169.0.1', '203.0.113.1', '224.0.0.1', '255.255.255.255']) {
    assert.throws(() => parse({ host: address }))
    assert.throws(() => parse({ client: address }))
  }
  for (const change of [{ host: binding.client }, { port: undefined }, { port: 0 }, { port: '8443' },
    { upstreamPort: 8443 }, { model: 'other' }, { upstreamHost: binding.host }, { key: 'unused' }]) {
    assert.throws(() => parse(change))
  }
  assert.throws(() => parseConfig('{"host":"0.0.0.0",' + JSON.stringify(config).slice(1)))
  assert.throws(() => lanBinding({}))
})

test('partial binding and bind failure cannot fall back to a different listener', async t => {
  const attempts = []
  t.mock.method(Server.prototype, 'listen', function (options) {
    attempts.push(options)
    queueMicrotask(() => this.emit('error', new Error('synthetic bind failure')))
    return this
  })
  await assert.rejects(startGateway({ ...params, client: undefined }), /Invalid LAN binding/)
  await assert.rejects(startGateway(params), /synthetic bind failure/)
  assert.deepEqual(attempts, [{ host: binding.host, port: 8443, exclusive: true }])
})

test('only the designated TCP peer passes the first connection listener, forwarded headers cannot override it', async t => {
  let server
  const listen = Server.prototype.listen
  t.mock.method(Server.prototype, 'listen', function () {
    server = this
    return listen.call(this, 0, '127.0.0.1')
  })
  const gateway = await startGateway(params)
  t.after(() => gateway.close())
  const first = server.listeners('connection')[0]
  let dropped = 0
  const socket = { remoteAddress: binding.client, destroy() { dropped++ } }
  first(socket)
  assert.equal(dropped, 0)
  socket.remoteAddress = binding.host
  first(socket)
  assert.equal(dropped, 1)
  server.emit('request', { socket, headers: { 'x-forwarded-for': binding.client } }, {})
  assert.equal(dropped, 2)

  // The actual loopback peer differs from the configured peer. Drop it before TLS.
  let accepted = false
  server.on('secureConnection', () => { accepted = true })
  const peer = connect({ host: '127.0.0.1', port: gateway.port })
  peer.setTimeout(1500, () => peer.destroy(new Error('unexpectedly open connection')))
  const closed = new Promise((resolve, reject) => {
    peer.on('error', error => { if (error.code !== 'ECONNRESET') reject(error) })
    peer.on('close', resolve)
  })
  await closed
  assert.equal(peer.bytesRead, 0)
  assert.equal(accepted, false)
})

test('the default listener remains ephemeral loopback and releases its port', async t => {
  const listen = Server.prototype.listen
  t.mock.method(Server.prototype, 'listen', function (options) {
    assert.deepEqual(options, { host: '127.0.0.1', port: 0, exclusive: true })
    return listen.call(this, options)
  })
  const gateway = await startGateway({ ...params, host: undefined, client: undefined, port: undefined })
  assert.ok(gateway.port > 0)
  const listening = Server.prototype.listen.mock.calls[0].this
  const closed = once(listening, 'close')
  await gateway.close()
  await closed
  assert.equal(listening.listening, false)
})

test('launcher rejects missing, relative or extra arguments with a sanitized error', () => {
  const entry = fileURLToPath(new URL('./serve.mjs', import.meta.url))
  for (const args of [[], ['synthetic-relative-path'], ['synthetic-relative-path', 'synthetic-extra']]) {
    const result = spawnSync(process.execPath, ['--no-warnings', entry, ...args], { encoding: 'utf8' })
    assert.equal(result.status, 1)
    assert.equal(result.stdout, '')
    assert.equal(result.stderr.trim(), 'LAG operation failed')
  }
})
