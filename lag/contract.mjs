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
export function chatRequest(data, model, models, maxTokens) {
  requireThat(only(data, ['model', 'messages', 'max_tokens', 'max_completion_tokens',
    'temperature', 'stream', 'chat_template_kwargs']))
  requireThat(typeof data.model === 'string' && data.model.length > 0)
  requireThat(model === data.model && models.includes(model), 403, 'model_denied')
  requireThat(data.stream === undefined || data.stream === false)
  requireThat(data.temperature === undefined ||
    (Number.isFinite(data.temperature) && data.temperature >= 0 && data.temperature <= 2))
  requireThat(data.chat_template_kwargs === undefined ||
    (only(data.chat_template_kwargs, ['enable_thinking']) && data.chat_template_kwargs.enable_thinking === false))
  requireThat(data.max_tokens === undefined || data.max_completion_tokens === undefined)
  const limit = data.max_tokens !== undefined ? data.max_tokens :
    data.max_completion_tokens !== undefined ? data.max_completion_tokens : maxTokens
  requireThat(Number.isSafeInteger(limit) && limit > 0)
  requireThat(limit <= maxTokens, 429, 'output_limit')
  requireThat(Array.isArray(data.messages) && data.messages.length > 0)
  const messages = data.messages.map(message => {
    requireThat(only(message, ['role', 'content']) && ['system', 'user', 'assistant'].includes(message.role))
    requireThat(typeof message.content === 'string' && message.content.trim().length > 0)
    return { role: message.role, content: message.content }
  })
  return { model, messages, stream: false, max_tokens: limit,
    temperature: data.temperature ?? 0, chat_template_kwargs: { enable_thinking: false } }
}

export function parseJSON(buffer, upstream = false) {
  try {
    return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(buffer))
  } catch {
    throw upstream ? new RequestError(502, 'invalid_upstream') : new RequestError(400, 'invalid_json')
  }
}

export function publicResponse(buffer, event, models, model, limit) {
  if (event.route === 'health') return { status: 'ok' }
  const data = parseJSON(buffer, true)
  if (event.route === 'models') {
    requireThat(Array.isArray(data?.data), 502, 'invalid_upstream')
    const available = models.includes(model) && data.data.some(item => item?.id === model)
    return { object: 'list', data: available ? [{ id: model, object: 'model' }] : [] }
  }

  const usage = {}
  for (const field of ['prompt_tokens', 'completion_tokens', 'total_tokens']) {
    const value = data?.usage?.[field]
    if (Number.isSafeInteger(value) && value >= 0) usage[field] = value
  }
  if (Object.keys(usage).length) event.usage = usage
  const choice = data?.choices?.[0]
  const content = choice?.message?.content
  requireThat(usage.completion_tokens === undefined || usage.completion_tokens <= limit,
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
