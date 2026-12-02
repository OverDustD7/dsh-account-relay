/**
 * OpenAI Chat Completions wire layer for Account Relay.
 *
 * Only the Chat Completions protocol is claimed as losslessly supported. The
 * translator keeps DSH's block and chunk vocabulary intact (text, reasoning and
 * tool calls), and it never retries a request whose stream already started.
 */

import { createRequire } from 'node:module'

const FALLBACK_DSH_VERSION = '0.2.3-alpha.2'

function dshVersion() {
  try {
    const requireFromCli = createRequire(process.argv[1] ?? import.meta.url)
    const manifest = requireFromCli('@deepseek-ai/dsh/package.json')
    if (typeof manifest?.version === 'string') return manifest.version
  } catch {
    // The version only affects the attribution product token.
  }
  return FALLBACK_DSH_VERSION
}

const ATTRIBUTION_VERSION = dshVersion()

/** RFC 9110 product token check for the launcher-provided suffix. */
const PRODUCT_RE = /^[!#$%&'*+.^_`|~0-9A-Za-z-]+(?:\/[!#$%&'*+.^_`|~0-9A-Za-z-]+)?$/

/**
 * The public application identity the DSH SDK requires on every provider
 * request. No secret, prompt or per-user fact belongs here.
 */
export function attributionHeaders(env = process.env) {
  const base = `deepseek-harness/${ATTRIBUTION_VERSION} (+https://github.com/deepseek-ai/deepseek-harness)`
  const suffix = typeof env.DSH_USER_AGENT_SUFFIX === 'string' ? env.DSH_USER_AGENT_SUFFIX.trim() : ''
  return { 'user-agent': suffix !== '' && PRODUCT_RE.test(suffix) ? `${base} ${suffix}` : base }
}

/** Extract the text of a content-block list. */
function textOf(content) {
  if (typeof content === 'string') return content
  if (!Array.isArray(content)) return ''
  return content
    .filter(block => block?.type === 'text' && typeof block.text === 'string')
    .map(block => block.text)
    .join('')
}

function systemReminder(text) {
  return `<system-reminder>\n${text.replaceAll('</system-reminder>', '<\\/system-reminder>')}\n</system-reminder>`
}

function imagePlaceholder(block) {
  const name = block?.attachment?.name
  return `[图片${typeof name === 'string' && name !== '' ? `：${name}` : '（未转发）'}]`
}

/**
 * Translate one DSH request into a Chat Completions body.
 * @param {object} options DSH GenerateOptions.
 * @param {string} upstreamModel the provider's own model id.
 * @returns {object} request body.
 */
export function buildChatRequest(options, upstreamModel) {
  const messages = []
  const systemParts = []
  if (typeof options.system === 'string' && options.system !== '') systemParts.push(options.system)

  let index = 0
  for (; index < options.messages.length; index += 1) {
    const message = options.messages[index]
    if (message.role !== 'system') break
    const text = textOf(message.content)
    if (text !== '') systemParts.push(text)
  }
  if (systemParts.length > 0) messages.push({ role: 'system', content: systemParts.join('\n\n') })

  for (; index < options.messages.length; index += 1) {
    const message = options.messages[index]
    switch (message.role) {
      case 'system': {
        const text = textOf(message.content)
        if (text !== '') messages.push({ role: 'user', content: systemReminder(text) })
        break
      }
      case 'developer': {
        const text = textOf(message.content)
        if (text !== '') messages.push({ role: 'user', content: systemReminder(text) })
        break
      }
      case 'user': {
        const parts = []
        for (const block of message.content ?? []) {
          if (block.type === 'text' && block.text !== '') parts.push({ type: 'text', text: block.text })
          else if (block.type === 'image') parts.push({ type: 'text', text: imagePlaceholder(block) })
        }
        if (parts.length === 0) continue
        messages.push({ role: 'user', content: parts.length === 1 && parts[0].type === 'text' ? parts[0].text : parts })
        break
      }
      case 'assistant': {
        const text = textOf(message.content)
        const calls = (message.content ?? []).filter(block => block.type === 'tool-call')
        if (text === '' && calls.length === 0) continue
        const entry = { role: 'assistant', content: text === '' ? null : text }
        if (calls.length > 0) {
          entry.tool_calls = calls.map(block => ({
            id: String(block.id),
            type: 'function',
            function: { name: block.name, arguments: block.arguments === '' ? '{}' : block.arguments },
          }))
        }
        messages.push(entry)
        break
      }
      case 'tool': {
        const text = textOf(message.content)
        messages.push({
          role: 'tool',
          tool_call_id: String(message.toolCallId),
          content: text === '' ? '(no output)' : text,
        })
        break
      }
      default:
        break
    }
  }

  const body = {
    ...(typeof options.reasoningEffort === 'string' ? { reasoning_effort: options.reasoningEffort } : {}),
    model: upstreamModel,
    messages,
    stream: true,
    stream_options: { include_usage: true },
  }
  if (typeof options.temperature === 'number') body.temperature = options.temperature
  if (typeof options.maxTokens === 'number' && options.maxTokens > 0) body.max_tokens = options.maxTokens
  if (Array.isArray(options.stop) && options.stop.length > 0) body.stop = options.stop
  const tools = (options.tools ?? []).filter(tool => tool.deferLoading !== true)
  if (tools.length > 0) {
    body.tools = tools.map(tool => ({
      type: 'function',
      function: {
        name: tool.name,
        description: tool.description,
        parameters: tool.parameters ?? { type: 'object', properties: {} },
      },
    }))
  }
  return body
}

/** Parse a Retry-After header as milliseconds. */
export function retryAfterMs(headers) {
  const value = headers?.get?.('retry-after')
  if (typeof value !== 'string') return undefined
  const numeric = Number(value)
  if (Number.isFinite(numeric) && numeric >= 0) return numeric * 1000
  const date = Date.parse(value)
  if (Number.isFinite(date)) return Math.max(0, date - Date.now())
  return undefined
}

/** Read only the error text fields of a provider error body. */
export function providerErrorDetail(text) {
  if (typeof text !== 'string' || text.trim() === '') return ''
  try {
    const parsed = JSON.parse(text)
    const error = parsed?.error ?? parsed
    if (typeof error === 'string') return error
    const message = typeof error?.message === 'string' ? error.message : ''
    const code = typeof error?.code === 'string' ? error.code : ''
    const type = typeof error?.type === 'string' ? error.type : ''
    return [code, type, message].filter(Boolean).join(' ') || text.slice(0, 400)
  } catch {
    return text.slice(0, 400)
  }
}

/** Internal-only detection of an explicit budget/quota rejection. */
const BUDGET_RE = /(?:policy\s+)?budget\s+(?:exceeded|exhausted|depleted)|insufficient[\s_-]+(?:quota|balance|credits?|budget)|quota[\s_-]+(?:exceeded|exhausted|reached)|out[\s_-]+of[\s_-]+(?:credits?|budget)/iu

/**
 * Classify an explicit HTTP rejection. Only explicit, non-streaming rejections
 * are eligible for switching lanes before output. Connection failures with
 * unknown delivery are handled separately by the adapter.
 *
 * Messages stay provider-neutral and never echo the upstream body. The body is
 * read only to recognize documented budget wording.
 * @param {number} status HTTP status.
 * @param {string} text response body (never surfaced verbatim).
 * @param {Headers} headers response headers.
 */
export function classifyHttpFailure(status, text, headers) {
  const detail = providerErrorDetail(text)
  if (BUDGET_RE.test(detail) || status === 402) {
    return { kind: 'quota', status, message: '额度/预算拒绝（上游明确拒绝）', failover: true, code: 'QUOTA' }
  }
  if (status === 429) {
    return { kind: 'rate-limit', status, message: '上游限流', failover: true, retryAfterMs: retryAfterMs(headers), code: 'RATE_LIMIT' }
  }
  if (status === 401 || status === 403) {
    return { kind: 'auth', status, message: '鉴权失败', failover: true, code: 'AUTH' }
  }
  if (status === 404) {
    return { kind: 'http', status, message: '上游没有该端点或模型', failover: true, code: 'HTTP_404' }
  }
  if (status === 408) {
    return { kind: 'timeout', status, message: '上游超时', failover: true, code: 'TIMEOUT' }
  }
  if (status >= 500) {
    return { kind: 'server', status, message: '上游服务错误', failover: true, code: 'SERVER', retryAfterMs: retryAfterMs(headers) }
  }
  return { kind: 'http', status, message: `上游请求被拒绝（HTTP ${status}）`, failover: status >= 400 && status <= 599, code: `HTTP_${status}` }
}

/** Read an SSE body into `data:` payload strings. */
export async function* parseSseBody(body) {
  const reader = body.getReader()
  const decoder = new TextDecoder()
  let buffer = ''
  try {
    while (true) {
      const { done, value } = await reader.read()
      if (done) break
      buffer += decoder.decode(value, { stream: true }).replaceAll('\r\n', '\n')
      let boundary = buffer.indexOf('\n\n')
      while (boundary >= 0) {
        const frame = buffer.slice(0, boundary)
        buffer = buffer.slice(boundary + 2)
        const lines = frame.split('\n')
        const data = lines.filter(line => line.startsWith('data:')).map(line => line.slice(5).trimStart())
        if (data.length > 0) yield data.join('\n')
        boundary = buffer.indexOf('\n\n')
      }
    }
    buffer += decoder.decode()
    if (buffer.trim() !== '') {
      const data = buffer.replaceAll('\r\n', '\n').split('\n')
        .filter(line => line.startsWith('data:')).map(line => line.slice(5).trimStart())
      if (data.length > 0) yield data.join('\n')
    }
  } finally {
    try {
      reader.releaseLock()
    } catch {
      // A cancelled body may already be released.
    }
  }
}

/**
 * Parse a provider completion into Chat Completions stream events.
 * Kept separate so the translator has one input vocabulary.
 */
export async function* jsonCompletionEvents(json) {
  const choice = Array.isArray(json?.choices) ? json.choices[0] : undefined
  if (choice === undefined) throw malformed('响应没有 choices')
  const message = choice.message ?? {}
  const delta = {}
  if (typeof message.reasoning_content === 'string') delta.reasoning_content = message.reasoning_content
  if (typeof message.reasoning === 'string') delta.reasoning = message.reasoning
  if (typeof message.content === 'string' && message.content !== '') delta.content = message.content
  if (Array.isArray(message.tool_calls)) delta.tool_calls = message.tool_calls
  yield { choices: [{ index: 0, delta, finish_reason: choice.finish_reason ?? 'stop' }], usage: json.usage ?? null }
  yield '[DONE]'
}

function malformed(detail) {
  const error = new Error(`Chat Completions 响应格式错误：${detail}`)
  error.code = 'MALFORMED_RESPONSE'
  error.failure = { message: error.message, code: 'MALFORMED_RESPONSE' }
  return error
}

function emptyResponse() {
  const error = new Error('Chat Completions 返回空响应')
  error.code = 'EMPTY_RESPONSE'
  error.failure = { message: error.message, code: 'EMPTY_RESPONSE' }
  return error
}

/** Map TokenUsage fields from an OpenAI usage object. */
export function mapUsage(usage) {
  if (typeof usage !== 'object' || usage === null) return null
  const inputTokens = Number.isFinite(usage.prompt_tokens) ? usage.prompt_tokens : 0
  const outputTokens = Number.isFinite(usage.completion_tokens) ? usage.completion_tokens : 0
  const totalTokens = Number.isFinite(usage.total_tokens) ? usage.total_tokens : inputTokens + outputTokens
  const result = { inputTokens, outputTokens, totalTokens }
  const cached = usage.prompt_tokens_details?.cached_tokens
  if (Number.isFinite(cached)) result.cacheReadTokens = cached
  const reasoning = usage.completion_tokens_details?.reasoning_tokens
  if (Number.isFinite(reasoning)) result.reasoningTokens = reasoning
  return result
}

/**
 * Translate Chat Completions stream events into DSH StreamChunks.
 * @param {AsyncIterable<object|string>} events parsed JSON events (or the '[DONE]' marker).
 * @returns {AsyncGenerator<object>} DSH chunks.
 */
export async function* translateChatEvents(events) {
  let nextIndex = 0
  let textIndex = null
  let textBuffer = ''
  let reasoningIndex = null
  let reasoningBuffer = ''
  const tools = new Map()
  let usage = { inputTokens: 0, outputTokens: 0 }
  let finishReason = null
  let sawDone = false
  let emitted = false

  for await (const raw of events) {
    if (raw === '[DONE]') {
      sawDone = true
      break
    }
    if (typeof raw !== 'object' || raw === null) continue
    if (raw.error !== undefined) {
      const error = new Error('上游流内错误（上游未完成本次响应）')
      error.code = 'SERVER'
      error.failure = { message: error.message, code: 'SERVER' }
      throw error
    }
    if (raw.usage !== undefined && raw.usage !== null) {
      const mapped = mapUsage(raw.usage)
      if (mapped !== null) usage = mapped
    }
    const choice = Array.isArray(raw.choices) ? raw.choices[0] : undefined
    if (choice === undefined) continue
    if (choice.index !== undefined && choice.index !== 0) continue
    const delta = choice.delta ?? choice.message ?? {}

    const reasoning = typeof delta.reasoning_content === 'string'
      ? delta.reasoning_content
      : typeof delta.reasoning === 'string' ? delta.reasoning : undefined
    if (typeof reasoning === 'string' && reasoning !== '') {
      if (reasoningIndex === null) {
        reasoningIndex = nextIndex++
        yield { type: 'block-start', index: reasoningIndex, blockType: 'reasoning' }
      }
      reasoningBuffer += reasoning
      emitted = true
      yield { type: 'reasoning-delta', index: reasoningIndex, text: reasoning }
    }

    if (typeof delta.content === 'string' && delta.content !== '') {
      if (textIndex === null) {
        textIndex = nextIndex++
        yield { type: 'block-start', index: textIndex, blockType: 'text' }
      }
      textBuffer += delta.content
      emitted = true
      yield { type: 'text-delta', index: textIndex, text: delta.content }
    }

    if (Array.isArray(delta.tool_calls)) {
      for (const [position, call] of delta.tool_calls.entries()) {
        const key = Number.isSafeInteger(call.index) ? call.index : position
        const args = typeof call.function?.arguments === 'string' ? call.function.arguments : ''
        const name = typeof call.function?.name === 'string' ? call.function.name : ''
        const id = typeof call.id === 'string' && call.id !== '' ? call.id : ''
        let tool = tools.get(key)
        if (tool === undefined) {
          tool = { blockIndex: nextIndex++, id: id || `call_${key}`, name, arguments: '' }
          tools.set(key, tool)
          emitted = true
          yield { type: 'block-start', index: tool.blockIndex, blockType: 'tool-call' }
          yield { type: 'tool-call-delta', index: tool.blockIndex, id: tool.id, name: tool.name, argumentsDelta: '' }
        } else {
          if (id !== '') tool.id = id
          if (name !== '' && tool.name === '') tool.name = name
        }
        if (args !== '') {
          tool.arguments += args
          emitted = true
          yield {
            type: 'tool-call-delta',
            index: tool.blockIndex,
            id: tool.id,
            ...tool.name === '' ? {} : { name: tool.name },
            argumentsDelta: args,
          }
        }
      }
    }

    if (typeof choice.finish_reason === 'string' && choice.finish_reason !== '') {
      finishReason = choice.finish_reason
    }
  }

  if (finishReason === 'content_filter') {
    const error = new Error('上游以内容安全策略拒绝了回答')
    error.code = 'CONTENT_REFUSED'
    error.failure = { message: error.message, code: 'CONTENT_REFUSED' }
    throw error
  }

  if (!emitted && (finishReason === null || finishReason === 'stop')) throw emptyResponse()
  if (finishReason === null && !sawDone) {
    const error = new Error('响应流提前关闭')
    error.code = 'STREAM_CLOSED'
    error.failure = { message: error.message, code: 'STREAM_CLOSED' }
    throw error
  }

  const closed = []
  if (textIndex !== null) closed.push({ index: textIndex, block: { type: 'text', text: textBuffer } })
  if (reasoningIndex !== null) closed.push({ index: reasoningIndex, block: { type: 'reasoning', text: reasoningBuffer } })
  for (const tool of tools.values()) {
    closed.push({
      index: tool.blockIndex,
      block: { type: 'tool-call', id: tool.id, name: tool.name, arguments: tool.arguments },
    })
  }
  closed.sort((a, b) => a.index - b.index)
  for (const entry of closed) yield { type: 'block-end', index: entry.index, block: entry.block }

  const mappedReason = finishReason === 'tool_calls'
    ? { kind: 'tool-calls' }
    : finishReason === 'length'
      ? { kind: 'max-tokens' }
      : { kind: 'stop' }
  yield { type: 'usage', usage }
  yield { type: 'finish', reason: mappedReason }
  if (!sawDone) {
    // Some compatible gateways end the SSE body without the marker; a settled finish is enough.
  }
}

/**
 * One upstream attempt. Returns once the body is available; the caller owns the
 * translated iterator and the lease lifecycle.
 */
export function createFetchAttempt(fetchImpl) {
  return async function attempt(request) {
    const headers = {
      ...attributionHeaders(),
      'content-type': 'application/json',
      accept: 'text/event-stream',
      ...request.apiKey === '' ? {} : { authorization: `Bearer ${request.apiKey}` },
      ...request.protocol === 'opencode-go'
        ? {
            'x-opencode-client': 'dsh-account-relay',
            'x-opencode-session': request.sessionId !== '' ? request.sessionId : `account-relay-${request.accountId}`,
          }
        : {},
    }
    const response = await fetchImpl(`${request.baseURL.replace(/\/+$/u, '')}/chat/completions`, {
      method: 'POST',
      headers,
      body: JSON.stringify(request.body),
      signal: request.signal,
      redirect: 'error',
    })
    return { response, headers }
  }
}
