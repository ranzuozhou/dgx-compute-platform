import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { existsSync, mkdtempSync, readFileSync, rmdirSync, statSync, unlinkSync } from 'node:fs'
import { createServer } from 'node:http'
import { request } from 'node:https'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, before, test } from 'node:test'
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
const task = { model, messages: [{ role: 'user', content: prompt }], stream: false,
  temperature: 0, max_tokens: 8, chat_template_kwargs: { enable_thinking: false } }
const usage = { prompt_tokens: 6, completion_tokens: 2, total_tokens: 8 }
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

function client(port, path, key, { method = path === chat ? 'POST' : 'GET', headers = {},
  ca = tls.cert, servername } = {}) {
  const req = request({ hostname: host, port, method, path, ca, servername, rejectUnauthorized: true,
    agent: false, signal: AbortSignal.timeout(5000), headers: {
      ...(key ? { Authorization: 'Bearer ' + key } : {}),
      ...(method === 'POST' ? { 'Content-Type': 'application/json' } : {}), ...headers
    } })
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
    seen.push({ id: req.headers['x-request-id'], method: req.method, path: req.url,
      hasAuth: !!req.headers.authorization, hasExtra: !!req.headers['x-extra'],
      model: payload?.model, limit: payload?.max_tokens, stream: payload?.stream })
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
  const f = await fixture(t, { maxBytes: 512, maxTokens: 8 })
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
  await f.deny(429, chat, key, { body: { ...task, max_tokens: 9 } })
  await f.deny(429, chat, key, { body: 'x'.repeat(513) })
  await f.deny(429, chat, key, { body: 'x'.repeat(513), headers: { 'Transfer-Encoding': 'chunked' } })
  for (const change of [{ stream: true }, { tools: [] }, { temperature: 3 }, { max_tokens: 0 },
    { max_completion_tokens: 2 }, { messages: [] }, { messages: [{ role: 'tool', content: prompt }] },
    { messages: [{ role: 'user', content: [prompt] }] }, { chat_template_kwargs: { enable_thinking: true } }]) {
    await f.deny(400, chat, key, { body: { ...task, ...change } })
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
  assert.equal(f.seen[2].limit, 8)
  assert.equal(f.seen[2].stream, false)
  assert.equal(f.seen[2].model, model)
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

test('A04: unknown usage is not zero, incomplete or over-budget replies retain actual counts', async t => {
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
