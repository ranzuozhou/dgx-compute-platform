// Synthetic exchanges only. No listener, live configuration or network transport.
import { Readable } from 'node:stream'
import { check } from './scs.mjs'

const model = 'nemotron-3-super'
const answer = (content, finish_reason = 'stop', count = 1) => ({
  model, choices: [{ message: { content }, finish_reason }], usage: { completion_tokens: count }
})
const replies = ['', { data: [{ id: model }] }, answer(' OK\n', 'stop', 512), answer('5')]
const paths = ['/health', '/v1/models', '/v1/chat/completions', '/v1/chat/completions']
const scenarios = [
  { name: 'success' },
  { name: 'missing_port', config: { port: undefined } },
  { name: 'low_port', config: { port: '1023' }, error: 'invalid_port' },
  { name: 'high_port', config: { port: '65536' }, error: 'invalid_port' },
  { name: 'invalid_port', config: { port: '1024/' } },
  { name: 'ci_forbidden', config: { ci: true } },
  { name: 'windows_required', config: { platform: 'other' } },
  { name: 'unavailable', at: 0, failure: 'Error' },
  { name: 'not_ready', at: 0, status: 503 },
  { name: 'redirect_refused', at: 0, status: 302 },
  { name: 'authentication_refused', at: 1, status: 401 },
  { name: 'invalid_json', at: 1, body: '{' },
  { name: 'model_missing', at: 1, body: { data: [{ id: 'other' }] } },
  { name: 'invalid_request', at: 2, status: 400 },
  { name: 'timeout', at: 2, failure: 'AbortError' },
  { name: 'response_too_large', at: 2, body: 'x'.repeat(256 * 1024 + 1) },
  { name: 'model_mismatch', at: 2, body: { ...answer('OK'), model: 'other' } },
  { name: 'invalid_response', at: 2, body: { ...answer('OK'), error: 'synthetic' } },
  { name: 'missing_content', at: 2, body: {
    ...answer('OK'), choices: [{ message: { reasoning_content: 'OK' }, finish_reason: 'stop' }]
  } },
  { name: 'missing_finish', at: 2, body: { ...answer('OK'), choices: [{ message: { content: 'OK' } }] }, error: 'invalid_response' },
  { name: 'null_finish', at: 2, body: answer('OK', null), error: 'invalid_response' },
  { name: 'missing_usage', at: 2, body: { ...answer('OK'), usage: undefined }, error: 'invalid_usage' },
  { name: 'invalid_usage', at: 2, body: answer('OK', 'stop', '1') },
  { name: 'over_budget', at: 2, body: answer('OK', 'stop', 513), error: 'output_limit' },
  { name: 'output_limit', at: 2, body: answer('OK', 'length') },
  { name: 'incomplete_answer', at: 2, body: answer('OK', 'error'), error: 'invalid_response' },
  { name: 'answer_mismatch', at: 3, body: answer('OK') }
]

function validRequest({ hostname, port, family, agent, method, path, headers, signal }, body, index) {
  if (hostname !== '127.0.0.1' || family !== 4 || port !== 1024 || agent !== false ||
      path !== paths[index] || !(signal instanceof AbortSignal)) return false
  if (index < 2) return method === 'GET' && !body && Object.keys(headers).length === 0
  const data = JSON.parse(body)
  return method === 'POST' && Object.keys(headers).length === 1 && headers['Content-Type'] === 'application/json' &&
    data.model === model && data.stream === false && data.temperature === 0 && data.max_tokens === 512 &&
    data.chat_template_kwargs?.enable_thinking === false && data.messages.length === 1 &&
    data.messages[0].role === 'user' && data.messages[0].content.includes(index === 2 ? 'OK' : '2+3')
}

async function exercise(test) {
  const start = performance.now()
  const calls = []
  const result = await check({ platform: 'win32', port: '1024', ...test.config }, async (options, body) => {
    const i = calls.push({ options, body }) - 1
    const override = i === test.at ? test : {}
    if (override.failure) throw Object.assign(new Error('synthetic'), { name: override.failure })
    const value = override.body ?? replies[i]
    const bytes = Buffer.from(typeof value === 'string' ? value : JSON.stringify(value))
    return Object.assign(Readable.from([bytes.subarray(0, 1), bytes.subarray(1)]), { statusCode: override.status ?? 200 })
  })
  const expectedExitCode = test.config ? 2 : test.at === undefined ? 0 : 1
  const expectedCalls = test.config ? 0 : test.at === undefined ? paths.length : test.at + 1
  const expectedError = expectedExitCode === 0 ? undefined : test.error ?? test.name
  const passed = result.exitCode === expectedExitCode && result.ok === (expectedExitCode === 0) &&
    result.error === expectedError && calls.length === expectedCalls && result.checks.length === expectedCalls &&
    calls.every(({ options, body }, i) => validRequest(options, body, i) && result.checks[i].ok === (i !== test.at))
  return {
    name: test.name, passed, exitCode: result.exitCode, expectedExitCode,
    error: result.error, elapsedMs: Math.round(performance.now() - start)
  }
}

export async function run() {
  const cases = []
  for (const scenario of scenarios) cases.push(await exercise(scenario))
  const ok = cases.every(item => item.passed)
  return { ok, exitCode: ok ? 0 : 1, cases }
}
