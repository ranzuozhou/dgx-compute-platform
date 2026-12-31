import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { existsSync, mkdtempSync, readFileSync, rmdirSync, statSync, unlinkSync } from 'node:fs'
import { createServer, ServerResponse } from 'node:http'
import { request } from 'node:https'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, before, test } from 'node:test'
import { setTimeout as delay } from 'node:timers/promises'
import { streamText } from './contract.mjs'
import { openRegistry } from './registry.mjs'
import { startGateway } from './gateway.mjs'

const host = '127.0.0.1'
const model = 'synthetic-model'
const health = '/health'
const models = '/v1/models'
const chat = '/v1/chat/completions'
const access = { routes: ['health', 'models', 'chat'], models: [model] }
const prompt = 'synthetic-input-marker'
const answer = 'synthetic-output-marker'
const internal = 'synthetic-private-marker'
const minimal = { model, messages: [{ role: 'user', content: prompt }] }
const task = { ...minimal, stream: false,
  temperature: 0, max_tokens: 8, chat_template_kwargs: { enable_thinking: false } }
const usage = { prompt_tokens: 6, completion_tokens: 2, total_tokens: 8 }
// Preserve numeric literals on the wire, before conversion to a JS Number.
const rounded = ['128.00000000000001', '1000000000000000.01', '1e-400', '-1e-400', '1e-' + '9'.repeat(256)]
  .map(text => JSON.rawJSON(text))
const roundedUsage = Object.keys(usage).flatMap(field => rounded.map(value => ({ [field]: value })))
const windows = process.platform === 'win32'
let dir, tls

function restrictFixture() {
  if (!windows) {
    assert.equal(statSync(dir).mode & 0o777, 0o700)
    return
  }
  // Drop inherited ACEs only on this newly created, empty test directory.
  const powershell = join(process.env.SystemRoot, 'System32/WindowsPowerShell/v1.0/powershell.exe')
  execFileSync(powershell, ['-NoProfile', '-NonInteractive', '-Command', `
    $ErrorActionPreference = 'Stop'
    $path = $env:LAG_TEMP_FIXTURE
    $id = [Security.Principal.WindowsIdentity]::GetCurrent().User
    $item = Get-Item -LiteralPath $path -Force
    if (!$item.PSIsContainer -or ($item.Attributes -band [IO.FileAttributes]::ReparsePoint) -or
        (Get-ChildItem -LiteralPath $path -Force)) { throw 'Unsafe fixture' }
    $acl = [Security.AccessControl.DirectorySecurity]::new()
    $acl.SetAccessRuleProtection($true, $false)
    $acl.AddAccessRule([Security.AccessControl.FileSystemAccessRule]::new(
      $id, 'FullControl', 'ContainerInherit, ObjectInherit', 'None', 'Allow'))
    [IO.Directory]::SetAccessControl($path, $acl)
    $read = [IO.Directory]::GetAccessControl($path)
    $rules = $read.GetAccessRules($true,$true,[Security.Principal.SecurityIdentifier])
    if (!$read.AreAccessRulesProtected -or $rules.Count -ne 1 -or
        $rules[0].IdentityReference -ne $id -or $rules[0].AccessControlType -ne 'Allow' -or
        $rules[0].FileSystemRights -ne 'FullControl' -or
        $rules[0].InheritanceFlags -ne 'ContainerInherit, ObjectInherit' -or
        $rules[0].PropagationFlags -ne 'None') { throw 'Fixture ACL verification failed' }
  `], { env: { ...process.env, LAG_TEMP_FIXTURE: dir }, stdio: 'pipe' })
}

before(() => {
  dir = mkdtempSync(join(tmpdir(), 'lag-offline-'))
  restrictFixture()
  const gitSSL = windows && join(process.env.ProgramFiles, 'Git/usr/bin/openssl.exe')
  const openssl = gitSSL && existsSync(gitSSL) ? gitSSL : 'openssl'
  const file = join(dir, 'fixture.pem')
  try {
    const cert = execFileSync(openssl, ['req', '-x509', '-newkey', 'ec',
      '-pkeyopt', 'ec_paramgen_curve:prime256v1', '-nodes', '-keyout', file, '-days', '1',
      '-subj', '/CN=localhost', '-addext', 'subjectAltName=IP:127.0.0.1'], { stdio: 'pipe' })
    tls = { cert, key: readFileSync(file) }
  } finally {
    if (existsSync(file)) unlinkSync(file)
  }
})

after(() => { if (dir) rmdirSync(dir) })

function completion() {
  return { model, choices: [{ message: { role: 'assistant', content: answer }, finish_reason: 'stop' }],
    usage: { ...usage }, diagnostics: internal }
}

function upstreamResponse(res, path) {
  res.setHeader('X-Internal', internal)
  if (path === health) res.end(internal)
  else if (path === models) res.end(JSON.stringify({ data: [{ id: model, root: internal }, { id: internal }] }))
  else res.end(JSON.stringify(completion()))
}

function openRequest(port, path, key, { method = path === chat ? 'POST' : 'GET', headers = {},
  ca = tls.cert, servername, clientTimeoutMs = 5000 } = {}) {
  return request({ hostname: host, port, method, path, ca, servername, rejectUnauthorized: true,
    agent: false, signal: AbortSignal.timeout(clientTimeoutMs), headers: {
      ...(key ? { Authorization: 'Bearer ' + key } : {}),
      ...(method === 'POST' ? { 'Content-Type': 'application/json' } : {}), ...headers
    } })
}

function client(port, path, key, options) {
  const req = openRequest(port, path, key, options)
  const result = once(req, 'response').then(async ([res]) => {
    let raw = ''
    for await (const chunk of res) raw += chunk
    assert.ok(!raw.includes(internal) && !JSON.stringify(res.headers).includes(internal))
    assert.ok(!key || !raw.includes(key))
    return { status: res.statusCode, id: res.headers['x-request-id'], data: raw && JSON.parse(raw) }
  })
  return { req, result }
}

async function fixture(t, options = {}, retention = {}) {
  const file = join(dir, randomUUID() + '.sqlite')
  const seen = []
  const f = { file, seen, respond: upstreamResponse }
  const upstream = createServer(async (req, res) => {
    let text = ''
    for await (const chunk of req) text += chunk
    const payload = text ? JSON.parse(text) : null
    seen.push({ id: req.headers['x-request-id'], method: req.method, path: req.url, payload,
      hasAuth: !!req.headers.authorization, hasExtra: !!req.headers['x-extra'] })
    f.respond(res, req.url)
  })
  upstream.listen(0, host)
  await once(upstream, 'listening')
  f.upstream = upstream
  f.stop = async () => {
    await f.gateway?.close()
    f.gateway = undefined
    f.db?.close()
    f.db = undefined
  }
  t.after(async () => {
    await f.stop()
    await new Promise(resolve => upstream.close(resolve))
    if (existsSync(file)) unlinkSync(file)
  })
  f.start = async (create = false) => {
    f.db = openRegistry(file, { create, ...retention })
    f.gateway = await startGateway({ registry: f.db, ...tls, upstreamPort: upstream.address().port,
      model, timeoutMs: 2000, ...options })
  }
  await f.start(true)
  for (const callerId of ['alpha', 'beta']) {
    f.db.register({ callerId, name: callerId, ownerRef: 'test-owner', purpose: 'offline' })
    f.db.setAccess(callerId, access)
    f[callerId] = f.db.issue(callerId)
  }
  f.call = async (path, key, options = {}) => {
    const { req, result } = client(f.gateway.port, path, key, options)
    const body = options.body ?? (path === chat ? task : undefined)
    req.end(typeof body === 'string' ? body : JSON.stringify(body))
    return result
  }
  f.deny = async (status, path, key, options) => {
    const count = seen.length
    const reply = await f.call(path, key, options)
    assert.equal(reply.status, status)
    assert.equal(seen.length, count)
    const row = f.db.audit().find(item => item.request_id === reply.id)
    assert.equal(row.forwarded, 0)
    assert.equal(row.status, status)
    assert.equal(row.result, reply.data.error.code)
    return row
  }
  return f
}

test('A02: verified TLS, distinct callers, default deny and atomic permission changes', async t => {
  const f = await fixture(t)
  const { db, alpha, beta } = f
  assert.ok(alpha.key !== beta.key && alpha.key.length === 43)
  assert.ok(!JSON.stringify(db.getCaller('alpha')).includes(alpha.key))
  await assert.rejects(f.call(health, undefined, { ca: [] }), { code: 'DEPTH_ZERO_SELF_SIGNED_CERT' })
  await assert.rejects(f.call(health, undefined, { servername: 'mismatch.invalid' }),
    { code: 'ERR_TLS_CERT_ALTNAME_INVALID' })
  assert.equal(f.seen.length, 0)
  assert.equal(db.audit().length, 0)
  assert.equal((await f.deny(401, health)).caller_id, null)
  await f.deny(401, chat, 'z'.repeat(43))
  await f.deny(401, models, alpha.key, { headers: { Authorization: ['Bearer ' + alpha.key, 'Bearer ' + beta.key] } })
  db.register({ callerId: 'empty', name: 'empty', ownerRef: 'test', purpose: 'default deny' })
  await f.deny(403, health, db.issue('empty').key)
  db.setAccess('alpha', { routes: ['models'], models: [model] })
  await f.deny(403, health, alpha.key)
  await f.deny(403, chat, alpha.key)
  assert.throws(() => db.setAccess('alpha', { routes: ['health'], models: ['*'] }))
  assert.deepEqual(db.getCaller('alpha').routes, ['models'])
  assert.equal((await f.call(models, alpha.key)).status, 200)
  assert.equal((await f.call(health, beta.key)).status, 200)
  db.setAccess('alpha', { ...access, models: [] })
  assert.deepEqual((await f.call(models, alpha.key)).data.data, [])
  await f.deny(403, chat, alpha.key)
  assert.equal((await f.call(chat, beta.key)).status, 200)
})

test('A02: disable, re-enable, verify new before revoking old, reopen and exit independently', async t => {
  const f = await fixture(t)
  const { alpha, beta } = f
  f.db.setEnabled('alpha', false)
  assert.equal((await f.deny(403, chat, alpha.key)).result, 'disabled')
  assert.throws(() => f.db.issue('alpha'))
  assert.equal((await f.call(models, beta.key)).status, 200)
  f.db.setEnabled('alpha', true)
  const next = f.db.issue('alpha')
  assert.ok(next.key !== alpha.key)
  assert.equal((await f.call(models, alpha.key)).status, 200)
  assert.equal((await f.call(models, next.key)).status, 200)
  assert.throws(() => f.db.revoke('alpha', beta.keyId))
  f.db.revoke('alpha', alpha.keyId)
  assert.equal((await f.deny(401, models, alpha.key)).result, 'revoked_key')
  assert.equal((await f.call(models, next.key)).status, 200)
  assert.equal((await f.call(models, beta.key)).status, 200)
  f.db.setEnabled('beta', false)
  const count = f.db.audit().length
  await f.stop()
  assert.ok(f.upstream.listening)
  const bytes = readFileSync(f.file)
  for (const item of [alpha, beta, next]) assert.ok(!bytes.includes(item.key))
  assert.throws(() => openRegistry(f.file, { create: true }))
  await f.start()
  assert.equal(f.db.audit().length, count)
  await f.deny(401, models, alpha.key)
  await f.deny(403, models, beta.key)
  assert.equal((await f.call(models, next.key)).status, 200)
  f.db.setEnabled('beta', true)
  assert.equal((await f.call(models, beta.key)).status, 200)
  assert.ok(f.db.getCaller('alpha').keys.find(k => k.key_id === alpha.keyId).revoked_at)
})

test('A02: missing or unavailable registration never grants access', async t => {
  const f = await fixture(t)
  const absent = join(dir, 'missing.sqlite')
  assert.throws(() => openRegistry(absent))
  assert.equal(existsSync(absent), false)
  f.db.close()
  f.db = undefined
  const result = await f.call(chat, f.alpha.key)
  assert.equal(result.status, 503)
  assert.equal(result.data.error.code, 'registry_unavailable')
  assert.equal(f.seen.length, 0)
})

test('A03: exact methods and paths, bounded non-streaming text, no forwarding on rejection', async t => {
  const f = await fixture(t, { maxBytes: 512 })
  const key = f.alpha.key
  for (const path of ['/admin', '/v1/models?raw=true', '/v1//models', '/%68ealth', '/health/']) {
    await f.deny(404, path, key)
  }
  await f.deny(405, health, key, { method: 'POST' })
  await f.deny(405, chat, key, { method: 'PUT' })
  await f.deny(400, health, key, { body: 'test', headers: { 'Content-Length': 4 } })
  await f.deny(400, chat, key, { headers: { 'Content-Type': 'text/plain' } })
  await f.deny(400, chat, key, { body: '{' })
  await f.deny(403, chat, key, { body: { ...task, model: internal } })
  await f.deny(429, chat, key, { body: 'x'.repeat(513) })
  await f.deny(429, chat, key, { body: 'x'.repeat(513), headers: { 'Transfer-Encoding': 'chunked' } })
  for (const change of [{ stream: 'true' }, { tools: [] }, { temperature: 3 }, { temperature: null },
    { max_completion_tokens: 2 }, { messages: [] }, { messages: [{ role: 'tool', content: prompt }] },
    { messages: [{ role: 'user', content: [prompt] }] }]) {
    await f.deny(400, chat, key, { body: { ...task, ...change } })
  }
  for (const field of ['max_tokens', 'max_completion_tokens']) {
    for (const value of [null, 0, -1, 1.5, true, false, '128', Number.MAX_SAFE_INTEGER + 1, ...rounded]) {
      await f.deny(400, chat, key, { body: { ...minimal, [field]: value } })
    }
  }
  for (const template of [null, {}, [], { enable_thinking: null }, { enable_thinking: 0 },
    { enable_thinking: 'true' }, { enable_thinking: false, thinking_budget: 1 }]) {
    await f.deny(400, chat, key, { body: { ...minimal, chat_template_kwargs: template } })
  }
  assert.equal(f.seen.length, 0)
  assert.ok(!JSON.stringify(f.db.audit()).includes(internal))
})

test('A03: a change of authorization while uploading a body cannot pass through', async t => {
  const f = await fixture(t)
  const { req, result } = client(f.gateway.port, chat, f.alpha.key)
  const firstCheck = Promise.withResolvers()
  const authenticate = f.db.authenticate
  f.db.authenticate = key => {
    const caller = authenticate(key)
    firstCheck.resolve()
    return caller
  }
  const body = JSON.stringify(task)
  req.write(body.slice(0, -1))
  await Promise.race([firstCheck.promise, result])
  f.db.setAccess('alpha', { ...access, models: [] })
  req.end(body.slice(-1))
  assert.equal((await result).status, 403)
  assert.equal(f.seen.length, 0)
})

test('A03/A04: correlate the three routes, forwarding counts and actual usage without private data', async t => {
  const f = await fixture(t)
  const key = f.alpha.key
  const live = await f.call(health, key)
  const list = await f.call(models, key)
  const reply = await f.call(chat, key, { headers: { 'X-Extra': internal, 'X-Request-Id': internal } })
  assert.deepEqual(live.data, { status: 'ok' })
  assert.deepEqual(list.data, { object: 'list', data: [{ id: model, object: 'model' }] })
  assert.equal(reply.data.model, model)
  assert.equal(reply.data.choices[0].message.content, answer)
  assert.deepEqual(reply.data.usage, usage)
  assert.deepEqual(f.seen.map(r => [r.path, r.method]), [[health, 'GET'], [models, 'GET'], [chat, 'POST']])
  assert.deepEqual(f.seen[2].payload, task)
  assert.ok(f.seen.every(r => !r.hasAuth && !r.hasExtra))
  const ids = [live.id, list.id, reply.id]
  assert.equal(new Set(ids).size, 3)
  assert.deepEqual(f.seen.map(r => r.id), ids)
  const rows = f.db.audit()
  assert.deepEqual(rows.map(r => r.request_id), ids)
  assert.deepEqual(rows.map(r => r.route), ['health', 'models', 'chat'])
  assert.ok(rows.every(r => r.status === 200 && r.forwarded === 1 && r.result === 'ok' &&
    r.caller_id === 'alpha' && r.started_at > 0 && Number.isInteger(r.elapsed_ms) && r.elapsed_ms >= 0))
  assert.equal(rows[2].model, model)
  assert.deepEqual([rows[2].prompt_tokens, rows[2].completion_tokens, rows[2].total_tokens], [6, 2, 8])
  await f.deny(404, '/' + key, key)
  await f.deny(403, chat, key, { body: { ...task, model: key } })
  const bytes = readFileSync(f.file)
  for (const value of [key, 'Bearer ', 'Authorization', prompt, answer, internal]) {
    assert.ok(!bytes.includes(value))
  }
})

test('A03/A04: no retries, redirects or upstream diagnostics on errors and malformed replies', async t => {
  const f = await fixture(t)
  const cases = [
    [503, res => res.writeHead(503).end(internal)],
    [502, res => res.writeHead(500).end(internal)],
    [502, res => res.writeHead(302, { Location: '/other' }).end(internal)],
    [502, res => res.writeHead(101, { Connection: 'Upgrade', Upgrade: 'test' }).end()],
    [502, res => res.destroy()],
    [502, res => res.end('{')],
    [502, res => res.end('x'.repeat(256 * 1024 + 1))],
    [502, res => res.end(JSON.stringify({ ...completion(), model: internal }))],
    [502, res => res.end(JSON.stringify({ ...completion(), choices: [] }))]
  ]
  for (const [expected, respond] of cases) {
    f.respond = respond
    const before = f.seen.length
    const result = await f.call(chat, f.alpha.key)
    assert.equal(result.status, expected)
    assert.equal(f.seen.length, before + 1)
    assert.deepEqual(Object.keys(result.data), ['error'])
    const row = f.db.audit().at(-1)
    assert.equal(row.status, expected)
    assert.equal(row.request_id, result.id)
    assert.equal(row.forwarded, 1)
  }
  assert.ok(!readFileSync(f.file).includes(internal))
})

test('A03/A04: limit in flight, absolute timeout before and during response, recovery', async t => {
  const f = await fixture(t, { timeoutMs: 350 })
  for (const partial of [false, true]) {
    const arrived = Promise.withResolvers()
    f.respond = res => {
      if (partial) res.write('{')
      arrived.resolve()
    }
    const before = f.seen.length
    const pending = f.call(chat, f.alpha.key)
    await Promise.race([arrived.promise, pending])
    const row = f.db.audit().at(-1)
    assert.equal(row.status, null)
    assert.equal(row.result, 'pending')
    assert.equal(row.forwarded, 1)
    assert.equal((await f.deny(429, chat, f.beta.key)).result, 'busy')
    const result = await pending
    assert.equal(result.status, 504)
    assert.equal(result.id, row.request_id)
    assert.equal(f.seen.length, before + 1)
    const timedOut = f.db.audit().filter(r => r.request_id === result.id)
    assert.equal(timedOut.length, 1)
    assert.equal(timedOut[0].result, 'upstream_timeout')
    assert.equal(timedOut[0].status, 504)
    assert.equal(timedOut[0].completion_tokens, null)
    assert.ok(timedOut[0].elapsed_ms >= 300)
  }
  f.respond = upstreamResponse
  assert.equal((await f.call(health, f.beta.key)).status, 200)
  assert.equal(f.seen.length, 3)
  assert.equal(f.db.audit().length, 5)
})

test('A04: distinguish missing, zero and excessive usage, retaining actual counts on failure', async t => {
  const f = await fixture(t)
  const data = completion()
  f.respond = res => res.end(JSON.stringify(data))
  delete data.usage
  const without = await f.call(chat, f.alpha.key)
  assert.equal(without.status, 200)
  assert.ok(!('usage' in without.data))
  let row = f.db.audit().at(-1)
  assert.deepEqual([row.prompt_tokens, row.completion_tokens, row.total_tokens], [null, null, null])
  data.usage = { prompt_tokens: 0, completion_tokens: -1, total_tokens: internal }
  assert.deepEqual((await f.call(chat, f.alpha.key)).data.usage, { prompt_tokens: 0 })
  row = f.db.audit().at(-1)
  assert.deepEqual([row.prompt_tokens, row.completion_tokens, row.total_tokens], [0, null, null])

  data.usage = usage
  for (const finish of ['length', undefined, internal]) {
    data.choices[0].finish_reason = finish
    const rejected = await f.call(chat, f.alpha.key)
    assert.equal(rejected.status, 502)
    assert.equal(rejected.data.error.code, 'incomplete_response')
    assert.equal(f.db.audit().at(-1).completion_tokens, 2)
  }
  data.choices[0].finish_reason = 'stop'
  const exceeded = await f.call(chat, f.alpha.key, { body: { ...task, max_tokens: 1 } })
  assert.equal(exceeded.status, 502)
  assert.equal(exceeded.data.error.code, 'upstream_output_limit')
  row = f.db.audit().at(-1)
  assert.equal(row.status, 502)
  assert.equal(row.completion_tokens, 2)
  assert.equal(f.seen.length, 6)
  assert.equal(f.db.audit().length, 6)
  for (const count of [undefined, 0, 129]) {
    data.usage = count === undefined ? undefined : { completion_tokens: count }
    const result = await f.call(chat, f.alpha.key, { body: minimal })
    assert.equal(result.status, 200)
    assert.deepEqual(result.data.usage, data.usage)
    assert.equal(f.db.audit().at(-1).completion_tokens, count ?? null)
  }
  data.choices[0].message.content = ' \n '
  assert.equal((await f.call(chat, f.alpha.key, { body: minimal })).status, 502)
  for (const invalid of roundedUsage) {
    const [field] = Object.keys(invalid)
    const valid = { ...usage }
    delete valid[field]
    f.respond = res => res.end(JSON.stringify({ ...completion(), usage: { ...usage, ...invalid } }))
    for (const body of [minimal, task]) {
      const result = await f.call(chat, f.alpha.key, { body })
      assert.equal(result.status, 200)
      assert.deepEqual(result.data.usage, valid)
      assert.equal(f.db.audit().at(-1)[field], null)
    }
  }
  assert.ok(!readFileSync(f.file).includes(internal))
})

test('A04: count and age retention, including on reopen', async t => {
  const f = await fixture(t, {}, { maxRecords: 2 })
  if (!windows) assert.equal(statSync(f.file).mode & 0o777, 0o600)
  await f.call(health, f.alpha.key)
  const second = await f.call(models, f.beta.key)
  const last = await f.call(health)
  assert.deepEqual(f.db.audit().map(r => r.request_id), [second.id, last.id])
  await f.stop()
  assert.throws(() => openRegistry(f.file, { maxRecords: 10_001 }))
  assert.throws(() => openRegistry(f.file, { maxAgeMs: 7 * 86400_000 + 1 }))
  await new Promise(resolve => setTimeout(resolve, 40))
  f.db = openRegistry(f.file, { maxAgeMs: 20 })
  assert.deepEqual(f.db.audit(), [])
  assert.equal(f.db.getCaller('alpha').enabled, 1)
})

test('A04: storage failure blocks forwarding and never discloses diagnostics', async t => {
  const f = await fixture(t)
  const record = f.db.record
  f.db.record = event => {
    if (event.forwarded) throw new Error(internal)
    record(event)
  }
  const row = await f.deny(503, chat, f.alpha.key)
  assert.equal(row.result, 'registry_unavailable')
  assert.equal(f.seen.length, 0)
})

test('A04: shutdown drains an outstanding audit even after the client disconnects', async t => {
  const f = await fixture(t)
  const arrived = Promise.withResolvers()
  f.respond = res => arrived.resolve(res)
  const { req, result } = client(f.gateway.port, chat, f.alpha.key)
  req.end(JSON.stringify(task))
  const output = await Promise.race([arrived.promise, result])
  const rejected = assert.rejects(result, { code: 'ECONNRESET' })
  req.destroy()
  await rejected
  const stopped = f.stop()
  setTimeout(() => output.end(JSON.stringify(completion())), 50)
  await stopped
  assert.ok(f.upstream.listening)
  await f.start()
  const rows = f.db.audit()
  assert.equal(rows.length, 1)
  assert.equal(rows[0].request_id, f.seen[0].id)
  assert.equal(rows[0].completion_tokens, 2)
  assert.equal(rows[0].status, null)
  assert.equal(rows[0].result, 'client_disconnected')
})

const streaming = { ...task, stream: true }
const sse = { 'Content-Type': 'text/event-stream; charset=utf-8' }
const done = 'data: [DONE]\n\n'
const frame = data => 'data: ' + JSON.stringify(data) + '\n\n'
const delta = (content, finish_reason = null, usage) => frame({ model, usage,
  choices: [{ index: 0, delta: { content }, finish_reason }] })
const stop = delta(undefined, 'stop')
const length = delta(undefined, 'length')
const usageOnly = usage => frame({ model, choices: [], usage })
const reply = delta('你') + delta('好') + stop + done
const invalidUsage = ['bad', [], false, 0, { prompt_tokens: null }, { completion_tokens: '9' },
  { completion_tokens: 8.5 }, { total_tokens: Number.MAX_SAFE_INTEGER + 1 }]

function streamRequest(f, body = streaming) {
  const req = openRequest(f.gateway.port, chat, f.alpha.key)
  const response = once(req, 'response').then(([res]) => res)
  req.end(typeof body === 'string' ? body : JSON.stringify(body))
  return { req, response }
}

function checkStream(res) {
  assert.equal(res.statusCode, 200)
  assert.equal(res.headers['content-type'], 'text/event-stream')
  assert.equal(res.headers['cache-control'], 'no-store')
  assert.ok(!JSON.stringify(res.headers).includes(internal))
  res.setEncoding('utf8')
}

async function collect(res) {
  checkStream(res)
  let raw = ''
  try {
    for await (const chunk of res) raw += chunk
  } catch (error) {
    assert.equal(error.code, 'ECONNRESET')
  }
  assert.ok(!raw.includes(internal))
  if (!res.complete) {
    assert.ok(!raw.includes('[DONE]') && !raw.includes('"finish_reason":"stop"') &&
      !raw.includes('"finish_reason":"length"') && !raw.includes('"error"'))
  }
  return raw
}

function auditRow(f, res) {
  const id = res.headers['x-request-id']
  const rows = f.db.audit().filter(row => row.request_id === id)
  assert.equal(rows.length, 1)
  assert.equal(rows[0].status, 200)
  assert.equal(rows[0].forwarded, 1)
  return rows[0]
}

function expectedFrame(row, content, finish_reason = null) {
  return frame({ id: 'chatcmpl-' + row.request_id, object: 'chat.completion.chunk',
    created: Math.floor(row.started_at / 1000), model, choices: [{ index: 0, delta: { content }, finish_reason }] })
}

test('SAG-AC02: authorization, exact input bytes and optional generation parameters on the wire', async t => {
  const f = await fixture(t)
  const { db, alpha, beta } = f
  const options = { body: streaming }
  for (const stream of [null, 0, 1, 'false', [], {}]) {
    await f.deny(400, chat, alpha.key, { body: { ...streaming, stream } })
  }
  for (const change of [{ tools: [] }, { stream_options: {} }, { max_completion_tokens: 1 }]) {
    await f.deny(400, chat, alpha.key, { body: { ...streaming, ...change } })
  }
  await f.deny(401, chat, 'z'.repeat(43), options)
  db.setEnabled('beta', false)
  await f.deny(403, chat, beta.key, options)
  db.setEnabled('beta', true)
  db.setAccess('beta', { ...access, routes: ['health'] })
  await f.deny(403, chat, beta.key, options)
  db.setAccess('beta', { ...access, models: [] })
  await f.deny(403, chat, beta.key, options)
  db.revoke('beta', beta.keyId)
  await f.deny(401, chat, beta.key, options)
  await f.deny(403, chat, alpha.key, { body: { ...streaming, model: internal } })
  const text = JSON.stringify({ model, messages: [{ role: 'user', content: '问好' }],
    stream: true, max_completion_tokens: 128 })
  const exact = text + ' '.repeat(16_384 - Buffer.byteLength(text))
  await f.deny(429, chat, alpha.key, { body: exact + ' ' })
  await f.deny(429, chat, alpha.key, { body: exact + ' ', headers: { 'Transfer-Encoding': 'chunked' } })
  assert.equal(f.seen.length, 0)
  for (const body of [minimal, { ...minimal, stream: false }]) {
    const plain = await f.call(chat, alpha.key, { body })
    assert.equal(plain.data.choices[0].message.content, answer)
    assert.deepEqual(f.seen.at(-1).payload, { ...minimal, stream: false, temperature: 0 })
  }
  const legacy = { ...task, max_tokens: 128 }
  assert.equal((await f.call(chat, alpha.key, { body: legacy })).status, 200)
  assert.deepEqual(f.seen.at(-1).payload, legacy)
  for (const field of ['max_tokens', 'max_completion_tokens']) {
    for (const text of ['1', '128', '129', '9007199254740991', '1.0', '1e2', '1.2e1', '120e-1']) {
      const value = JSON.rawJSON(text)
      f.respond = res => res.end(JSON.stringify({ ...completion(), usage: { completion_tokens: value } }))
      const body = { ...minimal, [field]: value, temperature: 0.7 }
      const result = await f.call(chat, alpha.key, { body })
      assert.equal(result.status, 200)
      assert.equal(result.data.usage.completion_tokens, Number(text))
      assert.deepEqual(f.seen.at(-1).payload, { ...minimal, stream: false, temperature: 0.7, max_tokens: Number(text) })
    }
  }
  f.respond = res => res.writeHead(200, sse).end(reply)
  const response = await streamRequest(f, exact).response
  assert.ok((await collect(response)).endsWith(done))
  assert.deepEqual(f.seen.at(-1).payload, { model, messages: JSON.parse(text).messages,
    stream: true, temperature: 0, max_tokens: 128 })
  for (const options of [{}, { chat_template_kwargs: { enable_thinking: true } },
    { chat_template_kwargs: { enable_thinking: false } }]) {
    const body = { ...minimal, stream: true, ...options }
    assert.ok((await collect(await streamRequest(f, body).response)).endsWith(done))
    assert.deepEqual(f.seen.at(-1).payload, { ...body, temperature: 0 })
  }
})

test('SAG-AC02/04: check model rights before and after upload and never forward an aborted body', async t => {
  const f = await fixture(t)
  const { db, alpha } = f
  const body = JSON.stringify(streaming)
  const authenticate = db.authenticate
  for (const scenario of ['denied', 'revoked', 'cancelled']) {
    const checked = Promise.withResolvers()
    db.setAccess('alpha', scenario === 'denied' ? { ...access, models: [] } : access)
    db.authenticate = key => {
      const caller = authenticate(key)
      checked.resolve()
      return caller
    }
    const { req, result } = client(f.gateway.port, chat, alpha.key)
    req.write(body.slice(0, -1))
    await Promise.race([checked.promise, result])
    if (scenario === 'cancelled') {
      const rejected = assert.rejects(result, { code: 'ECONNRESET' })
      req.destroy()
      await rejected
      await f.gateway.close()
      f.gateway = undefined
      assert.equal(db.audit().at(-1).result, 'client_disconnected')
    } else {
      if (scenario === 'denied') db.setAccess('alpha', access)
      else db.setAccess('alpha', { ...access, models: [] })
      req.end('}')
      assert.equal((await result).status, 403)
    }
    assert.equal(db.audit().at(-1).forwarded, 0)
    assert.equal(f.seen.length, 0)
  }
})

test('SAG-AC03: each real UTF-8 delta reaches HTTPS before the next upstream write and EOF', async t => {
  const f = await fixture(t)
  const arrived = Promise.withResolvers()
  f.respond = res => {
    res.writeHead(200, { ...sse, 'X-Internal': internal })
    res.write(frame({ model, choices: [{ index: 0, delta: { role: 'assistant', reasoning: internal } }] }))
    arrived.resolve(res)
  }
  const { response } = streamRequest(f)
  const upstream = await Promise.race([arrived.promise, response])
  const start = f.db.audit()[0]
  assert.equal(start.result, 'pending')
  const first = Buffer.from(frame({ model, id: internal, choices: [{ index: 0, logprobs: internal,
    delta: { content: '你', reasoning_content: internal } }] })
    .replace(',"choices"', ',\r\ndata: "choices"').replace('\n\n', '\r\n\r\n'))
  const cut = first.indexOf('你') + 1
  // TCP can coalesce writes. Also feed exactly one byte at a time.
  const wire = Buffer.concat([first, Buffer.from(delta('好') + stop + done)])
  const fragmented = { headersDistinct: { 'content-type': ['text/event-stream'] }, complete: true,
    async *[Symbol.asyncIterator]() { for (const byte of wire) yield Buffer.of(byte) } }
  assert.deepEqual(await Array.fromAsync(streamText(fragmented, { model }, 8)), ['你', '好'])
  upstream.write(first.subarray(0, cut))
  await new Promise(resolve => setImmediate(resolve))
  upstream.write(first.subarray(cut, -1))
  await new Promise(resolve => setImmediate(resolve))
  upstream.write(first.subarray(-1))
  const res = await response
  checkStream(res)
  const reader = res[Symbol.asyncIterator]()
  async function expectFrame(expectedFrame) {
    let raw = ''
    while (!raw.endsWith('\n\n')) {
      const part = await reader.next()
      assert.ok(!part.done)
      raw += part.value
    }
    assert.equal(raw, expectedFrame)
  }
  await expectFrame(expectedFrame(start, '你'))
  assert.equal((await f.deny(429, chat, f.beta.key, { body: streaming })).result, 'busy')
  upstream.write(delta('好'))
  await expectFrame(expectedFrame(start, '好'))
  assert.equal(f.db.audit()[0].result, 'pending')
  upstream.end(stop + usageOnly({ ...usage, extra: internal }) + done)
  let tail = ''
  for await (const chunk of reader) tail += chunk
  assert.equal(tail, expectedFrame(start, undefined, 'stop') + done)
  assert.ok(res.complete)
  assert.deepEqual(f.seen, [{ id: start.request_id, path: chat, method: 'POST', payload: streaming,
    hasAuth: false, hasExtra: false }])
  const row = auditRow(f, res)
  assert.equal(row.request_id, start.request_id)
  assert.deepEqual([row.caller_id, row.model, row.route, row.result], ['alpha', model, 'chat', 'ok'])
  assert.deepEqual([row.prompt_tokens, row.completion_tokens, row.total_tokens], [6, 2, 8])
  assert.ok(row.elapsed_ms > 0)
  const bytes = readFileSync(f.file)
  for (const value of [f.alpha.key, prompt, '你', '好', internal]) assert.ok(!bytes.includes(value))
})

test('SAG-AC03: preserve visible text and await EOF and audit for both endings with optional usage', async t => {
  const f = await fixture(t)
  f.respond = res => res.writeHead(200, sse).end(delta(null) + delta('', null, null) + delta(' ') +
    delta(' 你好\n ', 'stop', { extra: internal }) + done)
  const res = await streamRequest(f).response
  const raw = await collect(res)
  assert.ok(res.complete && raw.endsWith(done))
  const frames = raw.slice(0, -done.length).trimEnd().split('\n\n').map(line => JSON.parse(line.slice(6)))
  assert.deepEqual(frames.map(item => item.choices[0].delta), [{ content: ' ' }, { content: ' 你好\n ' }, {}])
  const row = auditRow(f, res)
  assert.equal(row.result, 'ok')
  assert.deepEqual([row.prompt_tokens, row.completion_tokens, row.total_tokens], [null, null, null])
  f.respond = res => res.writeHead(200, sse).end(delta('好', 'stop', { ...usage, extra: internal }) + done)
  const valid = await streamRequest(f).response
  assert.ok((await collect(valid)).endsWith(done))
  assert.equal(auditRow(f, valid).completion_tokens, 2)

  const end = ServerResponse.prototype.end
  const endings = []
  t.mock.method(ServerResponse.prototype, 'end', function (...args) {
    if (this.socket?.encrypted) endings.push(f.db.audit().at(-1).result)
    return end.apply(this, args)
  })
  for (const [reason, result] of [['stop', 'ok'], ['length', 'truncated']]) {
    for (const count of [undefined, 0, 129]) {
      const tail = count === 129 ? usageOnly({ prompt_tokens: 6, completion_tokens: count,
        total_tokens: 135, completion_tokens_details: { reasoning_tokens: 100 } }) : ''
      const inline = count === 0 ? { completion_tokens: 0 } : undefined
      let upstream
      f.respond = res => {
        upstream = res
        res.writeHead(200, sse).write(delta('a') + delta('b', reason, inline) + tail + done)
      }
      const res = await streamRequest(f, { ...minimal, stream: true }).response
      checkStream(res)
      const reader = res[Symbol.asyncIterator]()
      let text = ''
      while (!text.includes('"content":"b"')) {
        const part = await reader.next()
        assert.ok(!part.done)
        text += part.value
      }
      const pending = f.db.audit().at(-1)
      assert.equal(pending.result, 'pending')
      assert.deepEqual(endings, [])
      assert.ok(!text.includes(reason) && !text.includes('[DONE]'))
      upstream.end()
      for await (const chunk of reader) text += chunk
      assert.ok(res.complete)
      assert.deepEqual(endings.splice(0), [result])
      const row = auditRow(f, res)
      assert.equal(row.request_id, pending.request_id)
      assert.equal(row.result, result)
      assert.equal(row.completion_tokens, count ?? null)
      assert.equal(text, expectedFrame(row, 'a') + expectedFrame(row, 'b') + expectedFrame(row, undefined, reason) + done)
    }
  }
  const exactUsage = { prompt_tokens: JSON.rawJSON('1.0'), completion_tokens: JSON.rawJSON('1.29e2'),
    total_tokens: JSON.rawJSON('1300e-1') }
  for (const [tail, expected] of [
    [delta('好', 'stop', { completion_tokens: 129 }), [null, 129, null]],
    [delta('好', 'length') + usageOnly({ completion_tokens: 129 }), [null, 129, null]],
    [delta('好', 'length', exactUsage), [1, 129, 130]],
    [delta('好', 'stop') + usageOnly(exactUsage), [1, 129, 130]]
  ]) {
    f.respond = res => res.writeHead(200, sse).end(tail + done)
    for (const max_completion_tokens of [undefined, 129]) {
      const res = await streamRequest(f, { ...minimal, stream: true, max_completion_tokens }).response
      assert.ok((await collect(res)).endsWith(done))
      const row = auditRow(f, res)
      assert.deepEqual([row.prompt_tokens, row.completion_tokens, row.total_tokens], expected)
    }
  }
})

test('SAG-AC04: before first text, reject upstream status, media, invalid frames and token overrun as JSON', async t => {
  const f = await fixture(t)
  const cases = [
    [503, res => res.writeHead(503).end(internal)],
    [502, res => res.writeHead(302, { Location: internal }).end(internal)],
    [502, res => res.writeHead(500).end(internal)],
    [502, res => res.writeHead(200, { 'Content-Type': 'application/json' }).end(reply)],
    [502, res => res.writeHead(200, { 'Content-Type': 'text/event-stream; charset=latin1' }).end(reply)],
    [502, res => res.destroy()]
  ]
  const badUTF8 = Buffer.from(delta('x') + stop + done)
  badUTF8[badUTF8.indexOf('"x"') + 1] = 0xff
  for (const invalid of [...invalidUsage, ...roundedUsage]) {
    f.respond = res => res.writeHead(200, sse).end(delta('你', null, invalid) + stop + done)
    const result = await f.call(chat, f.alpha.key, { body: streaming })
    assert.equal(result.status, 502)
    assert.equal(result.data.error.code, 'invalid_upstream')
    const row = f.db.audit().at(-1)
    assert.equal(row.request_id, result.id)
    assert.equal(row.status, 502)
    assert.equal(row.result, 'invalid_upstream')
  }
  for (const invalid of [badUTF8, 'data: {\n\n', 'event: error\n\n', 'data: {}\rdata: {}\n\n', done, stop + done,
    frame({ model, choices: [] }), frame({ model, choices: [{ index: 1, delta: { content: answer } }] }),
    frame({ model, choices: [{ index: 0, delta: { content: [] } }] }),
    delta(internal).replace(model, internal), delta(internal, 'unknown') + done, usageOnly(usage) + stop + done,
    ...['stop', 'length'].map(finish_reason => frame({ model, choices: [{ index: 0, finish_reason,
      delta: { reasoning_content: internal, tool_calls: [internal] } }] }) + done)]) {
    cases.push([502, res => res.writeHead(200, sse).end(invalid)])
  }
  cases.push([429, res => res.writeHead(200, sse).end(frame({ model, usage: { completion_tokens: 9 },
    choices: [{ index: 0, delta: { content: internal } }] }))])
  for (const [status, respond] of cases) {
    f.respond = respond
    const before = f.seen.length
    const result = await f.call(chat, f.alpha.key, { body: streaming })
    assert.equal(result.status, status)
    assert.equal(f.seen.length, before + 1)
    const row = f.db.audit().at(-1)
    assert.equal(row.status, status)
    assert.equal(row.request_id, result.id)
    assert.deepEqual(result.data, { error: { code: row.result } })
  }
  assert.equal(f.db.audit().at(-1).completion_tokens, 9)
  assert.ok(!readFileSync(f.file).includes(internal))
})

test('SAG-AC04: invalid tails and upstream disconnect cannot produce a terminal pair', async t => {
  const f = await fixture(t)
  const usageFrame = usageOnly(usage)
  const tooMany = [stop, length].map(ending => ending + usageOnly({ completion_tokens: 9 }) + done)
  const malformed = [...invalidUsage.map(value => delta(undefined, 'stop', value) + done),
    ...[...invalidUsage, undefined, null, {}, { extra: internal }, { completion_tokens: -1 }]
      .map(value => length + usageOnly(value) + done)]
  const tails = ['', 'data: ', 'data: {\n\n', stop, done, stop + done.slice(0, -1),
    stop + stop + done, stop + delta('more') + done, stop + done + done, stop + done + 'extra',
    stop + usageFrame + usageFrame + done, delta(answer).replace(model, internal),
    stop + usageOnly({ prompt_tokens: 0, completion_tokens: -1 }) + done,
    length, length + length + done, length + stop + done, stop + length + done, length + done + done,
    length + delta('more') + done, length + done + delta('more'), length + done + usageFrame,
    usageFrame + length + done, length + usageFrame + usageFrame + done, delta('', 'unknown') + done,
    ...malformed, ...tooMany, null]
  async function checkTail(tail, body) {
    let upstream
    f.respond = res => {
      upstream = res
      res.writeHead(200, sse).write(delta('你'))
    }
    const res = await streamRequest(f, body).response
    const output = collect(res)
    if (tail === null) upstream.destroy()
    else upstream.end(tail)
    const raw = await output
    assert.ok(raw.includes('你') && !res.complete)
    const row = auditRow(f, res)
    if (malformed.includes(tail)) assert.equal(row.result, 'invalid_upstream')
    assert.ok(['invalid_upstream', 'incomplete_response', 'upstream_unreachable',
      'upstream_output_limit'].includes(row.result))
    if (tooMany.includes(tail)) {
      assert.equal(row.result, 'upstream_output_limit')
      assert.equal(row.completion_tokens, 9)
    }
    return row
  }
  for (const tail of tails) await checkTail(tail, streaming)
  for (const max_tokens of [undefined, 128]) {
    const body = { ...minimal, stream: true, max_tokens }
    for (const reason of ['stop', 'length']) {
      for (const counts of roundedUsage) {
        const inline = delta(undefined, reason, counts)
        const separate = delta(undefined, reason) + usageOnly(counts)
        for (const tail of [inline, separate]) {
          const row = await checkTail(tail + done, body)
          assert.equal(row.result, 'invalid_upstream')
          assert.deepEqual([row.prompt_tokens, row.completion_tokens, row.total_tokens], [null, null, null])
        }
      }
    }
  }
  // Valid events, but the HTTP body ends one byte short.
  const incomplete = delta('你', 'length') + done
  f.respond = res => res.writeHead(200, { ...sse, 'Content-Length': Buffer.byteLength(incomplete) + 1,
    Connection: 'close' }).end(incomplete)
  const res = await streamRequest(f).response
  assert.ok((await collect(res)).includes('你') && !res.complete)
  assert.equal(auditRow(f, res).result, 'upstream_unreachable')
  for (const reason of ['stop', 'length']) {
    f.respond = res => res.writeHead(200, sse).end(delta(' \t', reason) + done)
    const blank = await streamRequest(f).response
    await collect(blank)
    assert.ok(!blank.complete)
    assert.equal(auditRow(f, blank).result, 'incomplete_response')
  }
  f.respond = upstreamResponse
  assert.equal((await f.call(health, f.beta.key)).status, 200)
})

test('SOT: upstream and downstream cross the old byte boundary, including a single large event', async t => {
  const f = await fixture(t)
  const boundary = 256 * 1024
  const hidden = frame({ model, choices: [{ index: 0, delta: { reasoning: internal } }] })
  for (const size of [boundary - 1, boundary, boundary + 1]) {
    const wire = hidden.replace(internal, 'x'.repeat(size - Buffer.byteLength(hidden + reply) + internal.length)) + reply
    assert.equal(Buffer.byteLength(wire), size)
    f.respond = res => res.writeHead(200, sse).end(wire)
    const res = await streamRequest(f).response
    const text = await collect(res)
    const row = auditRow(f, res)
    assert.ok(res.complete)
    assert.equal(text, expectedFrame(row, '你') + expectedFrame(row, '好') + expectedFrame(row, undefined, 'stop') + done)
  }

  const sample = f.db.audit().at(-1)
  for (const reason of ['stop', 'length']) {
    const overhead = Buffer.byteLength(expectedFrame(sample, '') + expectedFrame(sample, undefined, reason) + done)
    for (const size of [boundary - 1, boundary, boundary + 1, boundary * 2]) {
      const bytes = size - overhead
      const content = '文'.repeat(Math.floor(bytes / 3)) + 'a'.repeat(bytes % 3)
      f.respond = res => res.writeHead(200, sse).end(delta(content, reason) + done)
      const res = await streamRequest(f).response
      const text = await collect(res)
      const row = auditRow(f, res)
      assert.ok(res.complete)
      assert.equal(Buffer.byteLength(text), size)
      assert.ok(text === expectedFrame(row, content) + expectedFrame(row, undefined, reason) + done)
      assert.equal(row.result, reason === 'stop' ? 'ok' : 'truncated')
    }
  }

  f.respond = res => res.writeHead(200, sse).end(hidden.replace(internal, 'x'.repeat(boundary + 1)) + stop + done)
  const empty = await f.call(chat, f.alpha.key, { body: streaming })
  assert.equal(empty.status, 502)
  assert.equal(empty.data.error.code, 'incomplete_response')

  const count = 3000
  const part = i => '第' + i + '段\n'
  let sent = 0
  f.respond = async res => {
    res.writeHead(200, sse)
    for (let i = 0; i < count; i++) {
      const wire = delta(part(i))
      sent += Buffer.byteLength(wire)
      if (!res.write(wire)) await once(res, 'drain')
    }
    const ending = delta('末段', 'stop') + usageOnly({ completion_tokens: 129 }) + done
    sent += Buffer.byteLength(ending)
    res.end(ending)
  }
  const long = await streamRequest(f, { ...minimal, stream: true }).response
  checkStream(long)
  let received = 0
  let index = 0
  let pending = ''
  for await (const chunk of long) {
    received += Buffer.byteLength(chunk)
    const frames = (pending + chunk).split('\n\n')
    pending = frames.pop()
    for (const line of frames) {
      if (index < count) assert.equal(JSON.parse(line.slice(6)).choices[0].delta.content, part(index))
      else if (index === count) assert.equal(JSON.parse(line.slice(6)).choices[0].delta.content, '末段')
      else if (index === count + 1) assert.equal(JSON.parse(line.slice(6)).choices[0].finish_reason, 'stop')
      else assert.equal(line, 'data: [DONE]')
      index++
    }
  }
  assert.ok(long.complete && sent > boundary && received > boundary)
  assert.equal(index, count + 3)
  assert.equal(pending, '')
  assert.equal(auditRow(f, long).completion_tokens, 129)
  t.diagnostic('Visible frames: ' + (count + 1) + ', upstream bytes: ' + sent +
    ', SSE bytes: ' + received + ', synthetic completion_tokens: 129')
})

async function stalledUploads(t, f, expectedMs) {
  const body = JSON.stringify({ model, messages: [{ role: 'user', content: 'upload never end' }],
    max_tokens: 16, stream: true })
  assert.equal(Buffer.byteLength(body), 115)
  const modes = [{ 'Content-Length': Buffer.byteLength(body) }, { 'Transfer-Encoding': 'chunked' }]
  const replies = await Promise.all(modes.map(async headers => {
    const clientTimeoutMs = expectedMs + 2000
    const { req, result } = client(f.gateway.port, chat, f.alpha.key, { headers, clientTimeoutMs })
    const disconnected = once(req, 'close', { signal: AbortSignal.timeout(clientTimeoutMs) })
    req.write(body.slice(0, -1)) // Never send the last byte or end the upload.
    const [timeout] = await Promise.all([result, disconnected])
    return timeout
  }))
  const rows = f.db.audit()
  assert.equal(rows.length, 2)
  for (const [i, timeout] of replies.entries()) {
    assert.equal(timeout.status, 504)
    assert.ok(timeout.id)
    assert.equal(timeout.data.error.code, 'upstream_timeout')
    const upload = rows.find(row => row.request_id === timeout.id)
    assert.ok(upload)
    assert.equal(upload.caller_id, 'alpha')
    assert.equal(upload.route, 'chat')
    assert.equal(upload.status, 504)
    assert.equal(upload.result, 'upstream_timeout')
    assert.equal(upload.forwarded, 0)
    assert.ok(upload.elapsed_ms >= expectedMs - 20 && upload.elapsed_ms < expectedMs + 1000)
    t.diagnostic(Object.keys(modes[i])[0] + ' upload timed out in ' + upload.elapsed_ms + ' ms')
  }
  assert.notEqual(replies[0].id, replies[1].id)
  assert.equal(f.seen.length, 0)
}

test('SOT: bound uploads and JSON, allow SSE to keep waiting and delivering past the old deadline', async t => {
  const defaults = await fixture(t, { timeoutMs: undefined })
  await stalledUploads(t, defaults, 10_000)
  assert.equal((await defaults.call(health, defaults.alpha.key)).status, 200)
  const f = await fixture(t, { timeoutMs: 300 })
  await stalledUploads(t, f, 300)
  const json = JSON.stringify(completion())
  for (const size of [256 * 1024, 256 * 1024 + 1]) {
    f.respond = res => res.end(json.padEnd(size))
    const result = await f.call(chat, f.alpha.key)
    assert.equal(result.status, size === 256 * 1024 ? 200 : 502)
  }

  const arrived = Promise.withResolvers()
  f.respond = res => arrived.resolve(res)
  const { response } = streamRequest(f)
  const upstream = await Promise.race([arrived.promise, response])
  await delay(350)
  upstream.writeHead(200, sse).write(frame({ model, choices: [{ index: 0, delta: { reasoning: internal } }] }))
  await delay(350)
  upstream.write(delta('你'))
  const res = await response
  const output = collect(res)
  for (const content of ['好', '，', '世', '界']) {
    await delay(90)
    upstream.write(delta(content))
  }
  upstream.write(delta('！', 'length') + done)
  await delay(350)
  assert.equal(f.db.audit().at(-1).result, 'pending')
  assert.ok(!res.complete)
  upstream.end()
  const text = await output
  const row = auditRow(f, res)
  assert.ok(res.complete && row.elapsed_ms > 1300)
  assert.equal(row.result, 'truncated')
  assert.equal(text, [...'你好，世界！'].map(c => expectedFrame(row, c)).join('') +
    expectedFrame(row, undefined, 'length') + done)

  const record = f.db.record
  for (const slow of ['pending', 'ok', 'truncated']) {
    f.db.record = event => {
      if (event.result === slow) Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 325)
      record(event)
    }
    const ending = slow === 'truncated' ? length : stop
    f.respond = res => res.writeHead(200, sse).end(delta('你') + ending + done)
    const res = await streamRequest(f).response
    assert.ok((await collect(res)).endsWith(done) && res.complete)
    assert.equal(auditRow(f, res).result, slow === 'truncated' ? 'truncated' : 'ok')
  }
  f.db.record = record
  f.respond = upstreamResponse
  assert.equal((await f.call(health, f.beta.key)).status, 200)
})

test('SAG-AC04: cancellation before upstream headers and after a delta closes upstream and releases busy', async t => {
  const f = await fixture(t)
  for (const partial of [false, true]) {
    const arrived = Promise.withResolvers()
    f.respond = res => {
      arrived.resolve(res)
      if (partial) res.writeHead(200, sse).write(delta('你'))
    }
    const { req, response } = streamRequest(f)
    const upstream = await Promise.race([arrived.promise, response])
    const closed = once(upstream, 'close', { signal: AbortSignal.timeout(1200) })
    const id = f.seen.at(-1).id
    if (partial) {
      const res = await response
      assert.equal(res.headers['x-request-id'], id)
      res.destroy()
    } else {
      const rejected = assert.rejects(response, { code: 'ECONNRESET' })
      req.destroy()
      await rejected
    }
    await closed
    assert.ok(!upstream.writableEnded)
    f.respond = upstreamResponse
    assert.equal((await f.call(health, f.beta.key)).status, 200)
    const row = f.db.audit().find(item => item.request_id === id)
    assert.equal(row.result, 'client_disconnected')
    assert.equal(row.status, partial ? 200 : null)
    assert.ok(row.elapsed_ms < 1200)
  }
  const end = ServerResponse.prototype.end
  let attempts = 0
  t.mock.method(ServerResponse.prototype, 'end', function (data, ...args) {
    if (this.socket?.encrypted && data?.includes('[DONE]')) {
      attempts++
      this.write(data.slice(0, 6))
      return this.destroy()
    }
    return end.call(this, data, ...args)
  })
  let upstream
  f.respond = res => {
    upstream = res
    res.writeHead(200, sse).write(delta('你'))
  }
  const res = await streamRequest(f).response
  const output = collect(res)
  upstream.end(length + done)
  assert.ok((await output).includes('你') && !res.complete)
  f.respond = upstreamResponse
  assert.equal((await f.call(health, f.beta.key)).status, 200)
  assert.equal(attempts, 1)
  assert.equal(auditRow(f, res).result, 'client_disconnected')
})

test('SOT: drain waits resume, release listeners and stop on reset, cancellation or shutdown', async t => {
  const f = await fixture(t, { timeoutMs: 250 })
  const write = ServerResponse.prototype.write
  let blocked, writes, repeat
  const listeners = []
  t.mock.method(ServerResponse.prototype, 'write', function (...args) {
    const writable = write.apply(this, args)
    if (!this.socket?.encrypted) return writable
    writes++
    if (!repeat && writes > 1) return writable
    blocked = this
    if (repeat) setImmediate(() => {
      listeners.push([this.listenerCount('drain'), this.listenerCount('error')])
      this.emit('drain')
    })
    return false
  })

  repeat = true
  writes = 0
  f.respond = res => res.writeHead(200, sse).end(delta('a').repeat(32) + stop + done)
  const long = await streamRequest(f).response
  assert.ok((await collect(long)).endsWith(done))
  assert.equal(writes, 32)
  assert.equal(listeners.length, 32)
  assert.ok(listeners.every(([drain, error]) => drain === 1 && error === listeners[0][1]))
  assert.equal(blocked.listenerCount('drain'), 0)

  repeat = false
  for (const action of ['resume', 'reset', 'cancel', 'shutdown']) {
    writes = 0
    let upstream
    f.respond = res => {
      upstream = res
      res.writeHead(200, sse).write(delta('你') + delta('好'))
    }
    const res = await streamRequest(f).response
    const closed = once(upstream, 'close', { signal: AbortSignal.timeout(2000) })
    const output = action === 'cancel' ? once(blocked, 'close') : collect(res)
    assert.equal((await f.deny(429, health, f.beta.key)).result, 'busy')
    assert.equal(writes, 1)
    assert.equal(blocked.listenerCount('drain'), 1)
    assert.equal(f.db.audit().find(row => row.request_id === res.headers['x-request-id']).result, 'pending')
    if (action === 'resume') {
      await delay(300)
      assert.equal(writes, 1)
      blocked.emit('drain')
      upstream.end(stop + done)
    } else if (action === 'reset') upstream.destroy()
    else if (action === 'cancel') res.destroy()
    else {
      await f.gateway.close()
      f.gateway = undefined
    }
    const raw = await output
    await closed
    if (action !== 'cancel') {
      assert.equal(raw.includes('好'), action === 'resume')
      assert.equal(raw.endsWith(done), action === 'resume')
    }
    assert.equal(res.complete, action === 'resume')
    assert.equal(blocked.listenerCount('drain'), 0)
    if (f.gateway) {
      f.respond = upstreamResponse
      assert.equal((await f.call(health, f.beta.key)).status, 200)
    }
    const expected = { resume: 'ok', reset: 'upstream_unreachable', cancel: 'client_disconnected',
      shutdown: 'gateway_closing' }
    assert.equal(auditRow(f, res).result, expected[action])
  }
})

test('SAG-AC04: failed pending or final audit never authorizes forwarding or the success pair', async t => {
  const f = await fixture(t)
  const record = f.db.record
  f.db.record = event => {
    if (event.result === 'pending') throw new Error(internal)
    record(event)
  }
  await f.deny(503, chat, f.alpha.key, { body: streaming })
  let upstream
  f.respond = res => {
    upstream = res
    res.writeHead(200, sse).write(delta('你'))
  }
  f.db.record = event => {
    if (event.result === 'ok' || event.result === 'truncated') throw new Error(internal)
    record(event)
  }
  for (const ending of [stop, length]) {
    const res = await streamRequest(f).response
    const output = collect(res)
    upstream.end(ending + done)
    assert.ok((await output).includes('你') && !res.complete)
    assert.equal(auditRow(f, res).result, 'registry_unavailable')
  }
  assert.ok(!readFileSync(f.file).includes(internal))
  f.db.record = record
  f.respond = upstreamResponse
  assert.equal((await f.call(health, f.beta.key)).status, 200)
})

test('SOT: shutdown interrupts SSE waiting for headers, visible text, EOF or the final write', async t => {
  const end = ServerResponse.prototype.end
  const terminal = Promise.withResolvers()
  t.mock.method(ServerResponse.prototype, 'end', function (data, ...args) {
    if (this.socket?.encrypted && data?.includes('[DONE]')) {
      terminal.resolve()
      return this
    }
    return end.call(this, data, ...args)
  })
  for (const phase of ['headers', 'hidden', 'eof', 'terminal']) {
    const f = await fixture(t)
    const arrived = Promise.withResolvers()
    f.respond = res => {
      const closed = once(res, 'close', { signal: AbortSignal.timeout(2000) })
      arrived.resolve({ closed })
      if (phase === 'hidden') res.writeHead(200, sse).write(delta(null))
      if (phase === 'eof') res.writeHead(200, sse).write(reply)
      if (phase === 'terminal') res.writeHead(200, sse).end(reply)
    }
    const visible = phase === 'eof' || phase === 'terminal'
    const result = visible ? streamRequest(f).response : f.call(chat, f.alpha.key, { body: streaming })
    const { closed } = await Promise.race([arrived.promise, result])
    const res = visible && await result
    const output = visible && collect(res)
    if (phase === 'terminal') await Promise.race([terminal.promise, output])
    await f.gateway.close()
    f.gateway = undefined
    await closed
    if (visible) {
      assert.ok((await output).includes('你') && !res.complete)
    } else {
      const failure = await result
      assert.equal(failure.status, 503)
      assert.equal(failure.data.error.code, 'gateway_closing')
    }
    const rows = f.db.audit()
    assert.equal(rows.length, 1)
    assert.equal(rows[0].status, visible ? 200 : 503)
    assert.equal(rows[0].result, 'gateway_closing')
  }

  // A request still uploading when close starts must not create a new long stream.
  const f = await fixture(t)
  const checked = Promise.withResolvers()
  const authenticate = f.db.authenticate
  f.db.authenticate = key => {
    checked.resolve()
    return authenticate(key)
  }
  const { req, result } = client(f.gateway.port, chat, f.alpha.key)
  req.write(JSON.stringify(streaming).slice(0, -1))
  await Promise.race([checked.promise, result])
  const closing = f.gateway.close()
  req.end('}')
  assert.equal((await result).status, 503)
  await closing
  f.gateway = undefined
  assert.equal(f.seen.length, 0)
  assert.equal(f.db.audit().at(-1).result, 'gateway_closing')
})
