export class RequestError extends Error {
  constructor(status, code) {
    super(code)
    this.status = status
  }
}

export function requireThat(condition, status = 400, code = 'invalid_request') {
  if (!condition) throw new RequestError(status, code)
}

const endpoints = new Map([
  ['/health', { route: 'health', method: 'GET' }],
  ['/v1/models', { route: 'models', method: 'GET' }],
  ['/v1/chat/completions', { route: 'chat', method: 'POST' }]
])

// Exact request target only. Neither unknown paths nor caller-supplied model
// strings are safe audit fields. Only retain entries from trusted configuration.
export function authorize(req, registry, event) {
  const target = endpoints.get(req.url)
  event.route = target?.route ?? null
  const auth = req.headersDistinct.authorization
  const key = auth?.length === 1 && /^Bearer ([A-Za-z0-9_-]{43})$/i.exec(auth[0])?.[1]
  const caller = key && registry.authenticate(key)
  requireThat(caller, 401, auth ? 'invalid_key' : 'missing_key')
  event.callerId = caller.callerId
  requireThat(!caller.revoked, 401, 'revoked_key')
  requireThat(caller.enabled, 403, 'disabled')
  requireThat(target, 404, 'unknown_route')
  requireThat(target.method === req.method, 405, 'wrong_method')
  requireThat(caller.routes.includes(target.route), 403, 'route_denied')
  return caller.models
}

function only(value, fields) {
  return value && typeof value === 'object' && !Array.isArray(value) &&
    Object.keys(value).every(key => fields.includes(key))
}

// Construct a fresh, bounded, text-only request. Never proxy arbitrary JSON.
export function chatRequest(data, model, models) {
  requireThat(only(data, ['model', 'messages', 'max_tokens', 'max_completion_tokens',
    'temperature', 'stream', 'chat_template_kwargs']))
  requireThat(typeof data.model === 'string' && data.model.length > 0)
  requireThat(model === data.model && models.includes(model), 403, 'model_denied')
  requireThat(data.stream === undefined || typeof data.stream === 'boolean')
  requireThat(data.temperature === undefined ||
    (Number.isFinite(data.temperature) && data.temperature >= 0 && data.temperature <= 2))
  const template = data.chat_template_kwargs
  requireThat(template === undefined ||
    (only(template, ['enable_thinking']) && typeof template.enable_thinking === 'boolean'))
  requireThat(data.max_tokens === undefined || data.max_completion_tokens === undefined)
  const limit = data.max_tokens !== undefined ? data.max_tokens : data.max_completion_tokens
  requireThat(limit === undefined || (Number.isSafeInteger(limit) && limit > 0))
  requireThat(Array.isArray(data.messages) && data.messages.length > 0)
  const messages = data.messages.map(message => {
    requireThat(only(message, ['role', 'content']) && ['system', 'user', 'assistant'].includes(message.role))
    requireThat(typeof message.content === 'string' && message.content.trim().length > 0)
    return { role: message.role, content: message.content }
  })
  const body = { model, messages, stream: data.stream ?? false, temperature: data.temperature ?? 0 }
  if (limit !== undefined) body.max_tokens = limit
  if (template !== undefined) body.chat_template_kwargs = { enable_thinking: template.enable_thinking }
  return body
}

const usageFields = ['prompt_tokens', 'completion_tokens', 'total_tokens']

// A JSON fraction may round to a safe integer (including zero). Check only
// the digits right of the shifted decimal point, without expanding exponents.
// NaN leaves rejection or per-field omission to the existing validators.
function exactTokenNumber(key, value, context) {
  if (!Number.isSafeInteger(value) ||
      (key !== 'max_tokens' && key !== 'max_completion_tokens' && !usageFields.includes(key))) return value
  const [mantissa, exponent = '0'] = context.source.split(/[eE]/)
  const [whole, fraction = ''] = mantissa.split('.')
  const places = fraction.length - Number(exponent)
  return places > 0 && /[1-9]/.test((whole + fraction).slice(-places)) ? NaN : value
}

export function parseJSON(input, upstream = false) {
  try {
    const text = typeof input === 'string' ? input : new TextDecoder('utf-8', { fatal: true }).decode(input)
    return JSON.parse(text, exactTokenNumber)
  } catch {
    throw upstream ? new RequestError(502, 'invalid_upstream') : new RequestError(400, 'invalid_json')
  }
}

function readUsage(data, strict = false) {
  const usage = {}
  const source = data?.usage
  if (source == null) return usage
  if (strict) validFrame(typeof source === 'object' && !Array.isArray(source))
  for (const field of usageFields) {
    if (!Object.hasOwn(source, field)) continue
    const value = source[field]
    if (Number.isSafeInteger(value) && value >= 0) usage[field] = value
    else if (strict) throw new RequestError(502, 'invalid_upstream')
  }
  return usage
}

export function publicResponse(buffer, event, models, model, limit) {
  if (event.route === 'health') return { status: 'ok' }
  const data = parseJSON(buffer, true)
  if (event.route === 'models') {
    requireThat(Array.isArray(data?.data), 502, 'invalid_upstream')
    const available = models.includes(model) && data.data.some(item => item?.id === model)
    return { object: 'list', data: available ? [{ id: model, object: 'model' }] : [] }
  }

  const usage = readUsage(data)
  if (Object.keys(usage).length) event.usage = usage
  const choice = data?.choices?.[0]
  const content = choice?.message?.content
  requireThat(limit === undefined || usage.completion_tokens === undefined || usage.completion_tokens <= limit,
    502, 'upstream_output_limit')
  requireThat(data?.model === model && Array.isArray(data.choices) && data.choices.length === 1 &&
    typeof content === 'string' && content.trim().length > 0, 502, 'invalid_upstream')
  requireThat(choice.finish_reason === 'stop', 502, 'incomplete_response')
  return {
    id: 'chatcmpl-' + event.requestId, object: 'chat.completion',
    created: Math.floor(event.startedAt / 1000), model,
    choices: [{ index: 0, message: { role: 'assistant', content }, finish_reason: 'stop' }],
    usage: event.usage
  }
}

function validFrame(condition) {
  requireThat(condition, 502, 'invalid_upstream')
}

// Split only on LF bytes. This keeps both split CRLF and split multibyte
// characters intact until a complete line can be decoded strictly.
async function* dataEvents(incoming, limit) {
  const decoder = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true })
  let remaining = limit
  let parts = []
  let lines = []
  for await (const chunk of incoming) {
    remaining -= chunk.length
    requireThat(remaining >= 0, 429, 'output_limit')
    let start = 0
    for (let i = chunk.indexOf(10); i !== -1; i = chunk.indexOf(10, start)) {
      parts.push(chunk.subarray(start, i))
      start = i + 1
      let line
      try {
        line = decoder.decode(parts.length === 1 ? parts[0] : Buffer.concat(parts))
      } catch {
        throw new RequestError(502, 'invalid_upstream')
      }
      parts = []
      if (line.endsWith('\r')) line = line.slice(0, -1)
      validFrame(!line.includes('\r'))
      if (!line) {
        if (lines.length) yield lines.join('\n')
        lines = []
      } else if (!line.startsWith(':')) {
        validFrame(line.startsWith('data:'))
        lines.push(line.slice(line[5] === ' ' ? 6 : 5))
      }
    }
    if (start < chunk.length) parts.push(chunk.subarray(start))
  }
  validFrame(incoming.complete && !parts.length && !lines.length)
}

// Downstream metadata is generated locally. Only the gateway may emit the
// terminal pair, after clean EOF and a successful final audit.
export function streamFrame(event, content, finishReason = 'stop') {
  const choice = content === undefined
    ? { index: 0, delta: {}, finish_reason: finishReason }
    : { index: 0, delta: { content }, finish_reason: null }
  const chunk = { id: 'chatcmpl-' + event.requestId, object: 'chat.completion.chunk',
    created: Math.floor(event.startedAt / 1000), model: event.model, choices: [choice] }
  return 'data: ' + JSON.stringify(chunk) + '\n\n'
}

export async function* streamText(incoming, event, requestedTokens, limit, reserveTerminal) {
  const types = incoming.headersDistinct['content-type']
  validFrame(types?.length === 1 && !incoming.headersDistinct['content-encoding'] &&
    /^text\/event-stream(?:\s*;\s*charset\s*=\s*(?:utf-8|"utf-8"))?$/i.test(types[0]))
  let hasText = false
  let finishReason
  let usageTail = false
  let done = false
  for await (const value of dataEvents(incoming, limit)) {
    validFrame(!done)
    if (value === '[DONE]') {
      validFrame(finishReason)
      done = true
      continue
    }
    const data = parseJSON(value, true)
    validFrame(data?.model === event.model && data.error == null && Array.isArray(data.choices))
    const usage = readUsage(data, true)
    const hasUsage = Object.keys(usage).length > 0
    if (hasUsage) event.usage = { ...event.usage, ...usage }
    requireThat(requestedTokens === undefined || usage.completion_tokens === undefined ||
      usage.completion_tokens <= requestedTokens, 429, 'upstream_output_limit')
    if (finishReason) {
      validFrame(!usageTail && !data.choices.length && hasUsage)
      usageTail = true
      continue
    }
    const choice = data.choices[0]
    validFrame(data.choices.length === 1 && choice?.index === 0)
    const delta = choice.delta
    validFrame(delta && typeof delta === 'object' && !Array.isArray(delta) &&
      (delta.role == null || delta.role === 'assistant') &&
      (delta.content == null || typeof delta.content === 'string'))
    if (choice.finish_reason != null) {
      finishReason = choice.finish_reason
      requireThat(finishReason === 'stop' || finishReason === 'length', 502, 'incomplete_response')
      reserveTerminal?.(finishReason)
    }
    if (delta.content) {
      if (delta.content.trim()) hasText = true
      yield delta.content
    }
  }
  requireThat(hasText && done, 502, 'incomplete_response')
  event.result = finishReason === 'length' ? 'truncated' : 'ok'
}
