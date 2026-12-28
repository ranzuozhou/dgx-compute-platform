import { request } from 'node:http'

const model = 'nemotron-3-super'
const maxTokens = 512
const maxBytes = 256 * 1024
const steps = [
  { name: 'health', path: '/health' },
  { name: 'models', path: '/v1/models' },
  { name: 'clientA', prompt: 'Reply with exactly OK and nothing else.', answer: 'OK' },
  { name: 'clientB', prompt: 'Return only the decimal result of 2+3.', answer: '5' }
]

function configurationError({ platform, ci, port }) {
  if (ci) return 'ci_forbidden'
  if (platform !== 'win32') return 'windows_required'
  if (!port) return 'missing_port'
  if (!/^[1-9][0-9]{3,4}$/.test(port) || Number(port) < 1024 || Number(port) > 65535) return 'invalid_port'
}

function httpError(status) {
  if ([401, 403, 407].includes(status)) return 'authentication_refused'
  if (status >= 300 && status < 400) return 'redirect_refused'
  if (status === 400 || status === 422) return 'invalid_request'
  if (status === 503) return 'not_ready'
  return 'http_error'
}

function validate(step, bytes) {
  if (step.name === 'health') return
  let json
  try {
    json = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes))
  } catch {
    return 'invalid_json'
  }
  if (!json || typeof json !== 'object' || Array.isArray(json) || json.error != null) return 'invalid_response'
  if (step.name === 'models') {
    if (!Array.isArray(json.data)) return 'invalid_response'
    if (!json.data.some(item => item?.id === model)) return 'model_missing'
    return
  }
  if (json.model !== model) return 'model_mismatch'
  if (!Array.isArray(json.choices) || json.choices.length !== 1) return 'invalid_response'
  const choice = json.choices[0]
  if (choice?.finish_reason === 'length') return 'output_limit'
  if (choice?.finish_reason !== 'stop') return 'invalid_response'
  const count = json.usage?.completion_tokens
  if (!Number.isSafeInteger(count) || count < 1) return 'invalid_usage'
  if (count > maxTokens) return 'output_limit'
  const content = choice?.message?.content
  if (typeof content !== 'string' || !content.trim()) return 'missing_content'
  if (content.trim() !== step.answer) return 'answer_mismatch'
}

// A fresh direct connection for every request. No proxy, cookies, redirects or retries.
function direct(options, body) {
  return new Promise((resolve, reject) => {
    const req = request(options, resolve)
    req.on('error', reject)
    req.end(body)
  })
}

async function probe(step, port, send) {
  const body = step.prompt && JSON.stringify({
    model, messages: [{ role: 'user', content: step.prompt }],
    stream: false, temperature: 0, max_tokens: maxTokens, chat_template_kwargs: { enable_thinking: false }
  })
  // Bound the entire exchange, including connection setup and reading the body.
  const signal = AbortSignal.timeout(body ? 60_000 : 15_000)
  let response
  try {
    response = await send({
      hostname: '127.0.0.1', family: 4, port, agent: false, signal,
      method: body ? 'POST' : 'GET', path: step.path ?? '/v1/chat/completions',
      headers: body ? { 'Content-Type': 'application/json' } : {}
    }, body)
    const httpStatus = response.statusCode
    if (httpStatus !== 200) return { httpStatus, error: httpError(httpStatus) }
    const chunks = []
    let size = 0
    for await (const chunk of response) {
      size += chunk.length
      if (size > maxBytes) return { httpStatus, error: 'response_too_large' }
      chunks.push(chunk)
    }
    return { httpStatus, error: validate(step, Buffer.concat(chunks)) }
  } catch (err) {
    // Never include a remote body, error message, endpoint or headers in the report.
    return { error: signal.aborted || err?.name === 'AbortError' ? 'timeout' : 'unavailable' }
  } finally {
    response?.destroy()
  }
}

export async function check(config, send) {
  const error = configurationError(config)
  if (error) return { ok: false, exitCode: 2, error, checks: [] }
  const port = Number(config.port)
  const checks = []
  for (const step of steps) {
    const start = performance.now()
    const result = await probe(step, port, send)
    const elapsedMs = Math.round(performance.now() - start)
    checks.push({ name: step.name, ...result, ok: !result.error, elapsedMs })
    if (result.error) return { ok: false, exitCode: 1, error: result.error, checks }
  }
  return { ok: true, exitCode: 0, checks }
}

export function run() {
  return check({
    platform: process.platform, port: process.env.SCS_LOCAL_PORT,
    ci: process.env.CI !== undefined || process.env.GITHUB_ACTIONS !== undefined
  }, direct)
}
