/**
 * DSH LLM adapter for the Account Relay.
 *
 * The adapter owns the provider route `account-relay` and its virtual models.
 * Every attempt gets a lease from the arbiter; a lane switch is allowed only
 * after a confirmed failure and before any output was yielded.
 */

import { randomUUID } from 'node:crypto'
import {
  buildChatRequest,
  classifyHttpFailure,
  createFetchAttempt,
  jsonCompletionEvents,
  parseSseBody,
  translateChatEvents,
} from './upstream.js'
import {
  DEFAULT_BASE_RETRY_ATTEMPTS,
  DEFAULT_TRANSPORT_RETRY_ATTEMPTS,
  DEFAULT_TRANSPORT_RETRY_INTERVAL_MS,
} from './settings.js'

const NATIVE_TRANSPORT_FAILURES = new Map([
  ['TRANSPORT', '连接异常'],
  ['TIMEOUT', '请求超时'],
  ['STREAM_CLOSED', '响应流提前关闭'],
  ['CONNECTION_CLOSED', '连接提前关闭'],
  ['ECONNRESET', '连接被重置'],
  ['ETIMEDOUT', '连接超时'],
  ['ENOTFOUND', '域名解析失败'],
  ['EAI_AGAIN', '域名解析暂时失败'],
  ['ECONNREFUSED', '连接被拒绝'],
  ['ENETUNREACH', '网络不可达'],
  ['EHOSTUNREACH', '主机不可达'],
  ['UND_ERR_CONNECT_TIMEOUT', '建立连接超时'],
])
const CONNECTION_NOT_ESTABLISHED = new Set(['ECONNREFUSED', 'ENOTFOUND', 'EAI_AGAIN', 'ENETUNREACH', 'EHOSTUNREACH', 'UND_ERR_CONNECT_TIMEOUT'])
const NATIVE_REQUEST_ERRORS = new Map([
  ['CONTEXT_WINDOW_EXCEEDED', '上下文超出模型窗口'],
  ['IMAGE_OFFLOAD_REQUIRED', '需要卸载历史图片'],
  ['CONTENT_REFUSED', '请求被上游拒绝'],
  ['INVALID_REQUEST', '请求格式或参数被拒绝'],
  ['INVALID_TOOL_ARGUMENTS', '上游返回的工具参数无效'],
  ['UNKNOWN_MODEL', '上游找不到该模型'],
  ['NO_ADAPTER', '宿主未登记该提供商'],
  ['INVALID_PREPARED_CALL', '宿主未能准备模型请求'],
  ['MODEL_UNSUPPORTED', '上游不支持该模型'],
  ['UNSUPPORTED_REASONING_EFFORT', '上游不支持该推理档位'],
  ['UNSUPPORTED_CONTENT', '上游不支持请求里的内容类型'],
])
const DSH_REPAIR_CODES = new Set(['CONTEXT_WINDOW_EXCEEDED', 'IMAGE_OFFLOAD_REQUIRED', 'CONTENT_REFUSED'])
const EXPLICIT_NATIVE_REJECTIONS = new Set(['AUTH', 'QUOTA', 'ACCOUNT_QUOTA', 'RATE_LIMIT', 'INVALID_REQUEST'])
const SAFE_FAILURE_CODES = new Set([
  ...NATIVE_REQUEST_ERRORS.keys(), ...NATIVE_TRANSPORT_FAILURES.keys(),
  'ABORTED', 'ACCOUNT_QUOTA', 'ACCOUNT_UNAVAILABLE', 'AUTH', 'EMPTY_RESPONSE', 'INVALID_CREDENTIAL',
  'INVALID_RESPONSE', 'MALFORMED_RESPONSE', 'MISSING_CREDENTIAL', 'PI_AI_ERROR', 'QUOTA', 'RATE_LIMIT',
  'SATURATED', 'SERVER', 'UNKNOWN',
])

function safeFailureCode(code) {
  if (SAFE_FAILURE_CODES.has(code) || typeof code === 'string' && /^HTTP_[45][0-9]{2}$/.test(code)) return code
  return undefined
}

function httpStatus(value) {
  return Number.isInteger(value) && value >= 400 && value <= 599 ? value : undefined
}

function observedHttpStatus(value) {
  return Number.isInteger(value) && value >= 200 && value <= 599 ? value : undefined
}

function transportDetail(code, message) {
  if (code !== 'TRANSPORT') return undefined
  if (/\bstream ended (?:before|without)\b/i.test(message)) return 'STREAM_CLOSED'
  if (/\bECONNRESET\b|\bconnection reset\b/i.test(message)) return 'ECONNRESET'
  if (/\bother side closed\b|\bpremature close\b/i.test(message)) return 'CONNECTION_CLOSED'
  return undefined
}

function nativeActionKind(status, code) {
  if (code === 'ABORTED') return { kind: 'cancel' }
  if (status !== undefined && status >= 500) return { kind: 'server' }
  if (status === 402 || code === 'QUOTA' || code === 'ACCOUNT_QUOTA') return { kind: 'quota' }
  if (status === 429 || code === 'RATE_LIMIT') return { kind: 'rate-limit' }
  if (status === 401 || status === 403 || code === 'AUTH'
    || code === 'MISSING_CREDENTIAL' || code === 'INVALID_CREDENTIAL') return { kind: 'auth' }
  if (NATIVE_REQUEST_ERRORS.has(code) || status !== undefined) return { kind: 'request' }
  if (code === 'SERVER' || code === 'EMPTY_RESPONSE' || code === 'MALFORMED_RESPONSE') return { kind: 'server' }
  if (NATIVE_TRANSPORT_FAILURES.has(code)) return { kind: 'transport' }
  return { kind: 'ambiguous' }
}

function positiveRetryAfter(value) {
  return Number.isFinite(value) && value > 0 ? value : undefined
}

/** Read only the normalized, safe facts of a native terminal failure. */
function nativeFailureFacts(failure, confirmed = false) {
  if (failure === undefined || failure === null || typeof failure !== 'object') {
    return { status: undefined, code: '', retryAfterMs: undefined, action: { kind: 'ambiguous' }, replayable: confirmed }
  }
  const originalCode = typeof failure.code === 'string' ? failure.code : ''
  const code = safeFailureCode(originalCode) ?? ''
  const message = typeof failure.message === 'string' ? failure.message.slice(0, 256) : ''
  const statusMatch = /^\s*([45]\d\d)\b/u.exec(message)
    ?? /\b(?:HTTP(?:\/\d(?:\.\d)?)?(?:\s+(?:status|error))?|status(?:\s+code)?)\s*[:=]?\s+([45]\d\d)\b/iu.exec(message)
    ?? /^HTTP_([45]\d\d)$/u.exec(code)
  const status = observedHttpStatus(failure.status) ?? (statusMatch === null ? undefined : Number(statusMatch[1]))
  const retryAfterMs = positiveRetryAfter(failure.providerRetryAfterMs)
  const action = nativeActionKind(httpStatus(status), code)
  return {
    status,
    wireStatus: observedHttpStatus(failure.status),
    code,
    detailCode: action.kind === 'transport' ? transportDetail(code, message) : undefined,
    retryAfterMs,
    offloadImages: Number.isSafeInteger(failure.offloadImages) && failure.offloadImages > 0 ? failure.offloadImages : undefined,
    action,
    replayable: !DSH_REPAIR_CODES.has(code) && code !== 'ABORTED' && (status !== undefined || originalCode !== '' || confirmed),
  }
}

function nativeThrownFacts(error, replayUnknown = false) {
  const failure = error?.failure
  return nativeFailureFacts({
    code: failure?.code ?? (error?.name === 'TimeoutError' ? 'TIMEOUT' : error?.cause?.code ?? error?.code),
    status: observedHttpStatus(failure?.status) ?? observedHttpStatus(error?.status)
      ?? observedHttpStatus(error?.statusCode) ?? observedHttpStatus(error?.response?.status),
    message: failure?.message ?? error?.message,
    providerRetryAfterMs: failure?.providerRetryAfterMs,
    offloadImages: failure?.offloadImages,
  }, replayUnknown)
}

function nativeCallError(account, facts, phase) {
  const reasons = {
    quota: ['QUOTA', '额度耗尽'],
    'rate-limit': ['RATE_LIMIT', '请求被限流'],
    auth: ['AUTH', '认证失败'],
    server: ['SERVER', '服务端异常'],
  }
  const [code, reason] = reasons[facts.action.kind] ?? ['SERVER', '请求失败']
  const transport = facts.action.kind === 'transport'
  const status = facts.status === undefined
    ? transport ? '（HTTP 状态未记录）' : ''
    : `（HTTP ${facts.status}）`
  const detail = NATIVE_REQUEST_ERRORS.get(facts.code)
    ?? (transport ? NATIVE_TRANSPORT_FAILURES.get(facts.detailCode ?? facts.code) : undefined)
    ?? reason
  const classification = status === '' && facts.code !== '' && facts.code !== code ? `（${facts.code}）` : status
  const outwardCode = NATIVE_REQUEST_ERRORS.has(facts.code) || transport ? facts.code : code
  const description = transport ? `DSH 处理「${account.label}」请求时报告${detail}`
    : phase === 'prepare' && facts.status === undefined ? `DSH 未能准备「${account.label}」的请求：${detail}`
      : `上游「${account.label}」${detail}`
  return llmError(description + classification, outwardCode, {
    ...(facts.status === undefined ? {} : { status: facts.status }),
    ...(facts.offloadImages === undefined ? {} : { offloadImages: facts.offloadImages }),
  })
}

function nativeAttemptError(account, facts, phase, afterOutput = false) {
  return withAction(nativeCallError(account, facts, phase), {
    ...facts.action,
    status: facts.status,
    wireStatus: facts.wireStatus,
    upstreamCode: facts.code || undefined,
    detailCode: facts.detailCode,
    retryAfterMs: facts.retryAfterMs,
    failover: !afterOutput && facts.replayable,
    afterOutput,
    phase,
  })
}

function nativeVisibleChunk(chunk) {
  return chunk.type === 'block-start'
    || chunk.type === 'block-end'
    || chunk.type === 'text-delta'
    || chunk.type === 'reasoning-delta'
    || chunk.type === 'tool-call-delta'
}

/** A provider-neutral failure carrying the exact facts DSH normalizes. */
export function llmError(message, code, extra = {}) {
  const error = new Error(message)
  error.code = code
  error.failure = { message, code, ...extra }
  return error
}

function abortError() {
  const error = new Error('请求已取消')
  error.name = 'AbortError'
  error.code = 'ABORTED'
  error.failure = { message: error.message, code: 'ABORTED' }
  return error
}

function asAbort(error) {
  if (error?.name === 'AbortError') return true
  return false
}

function hasRetainedImage(messages) {
  return messages.some(({ content }) => Array.isArray(content)
    && content.some(block => block.type === 'image' && block.offloaded !== true))
}

function supportsImageInput(info) {
  return info?.inputModalities?.includes('image') === true
}

function restoreNativeReplay(messages, relayProvider, { provider, model }) {
  let restored = messages
  for (const [index, message] of messages.entries()) {
    if (message.role !== 'assistant' || message.source?.kind !== 'model'
      || message.source.provider !== relayProvider) continue
    const envelope = message.source.replayState
    const route = envelope?.response
    if (route?.kind !== 'account-relay-native' || route.version !== 1
      || route.provider !== provider || route.model !== model) continue
    if (restored === messages) restored = messages.slice()
    restored[index] = {
      ...message,
      source: { ...message.source, provider, model, replayState: { ...envelope, response: route.nativeResponse } },
    }
  }
  return restored
}

async function* sseEvents(response) {
  for await (const data of parseSseBody(response.body)) {
    if (data === '[DONE]') {
      yield '[DONE]'
      return
    }
    try {
      yield JSON.parse(data)
    } catch {
      const error = new Error('上游 SSE 数据不是有效 JSON')
      error.code = 'MALFORMED_RESPONSE'
      error.failure = { message: error.message, code: 'MALFORMED_RESPONSE' }
      throw error
    }
  }
}

/**
 * Create the DSH adapter object.
 * @param {object} deps dependencies.
 * @param {() => object} deps.getSettings validated settings snapshot.
 * @param {object} deps.pool the arbiter.
 * @param {object|undefined} deps.credentials DSH credentials service.
 * @param {Function} [deps.fetchImpl] fetch implementation.
 * @param {(message: string) => void} [deps.log] diagnostics sink.
 */
export function createAdapter(deps) {
  const getSettings = deps.getSettings
  const pool = deps.pool
  const getCredentials = deps.getCredentials ?? (() => deps.credentials)
  const getLlm = deps.getLlm ?? (() => undefined)
  const recordFailure = deps.recordFailure ?? (() => {})
  const recordDispatch = deps.recordDispatch ?? (() => {})
  const fetchImpl = deps.fetchImpl ?? globalThis.fetch
  const log = deps.log ?? (() => {})
  const attempt = createFetchAttempt(fetchImpl)

  function modelOf(provider, modelId, settings = getSettings()) {
    if (provider !== 'account-relay') {
      throw llmError(`Account Relay does not serve provider "${provider}"`, 'NO_ADAPTER')
    }
    const model = settings.models.find(candidate => candidate.id === modelId)
    if (model === undefined) {
      throw llmError(`未知的虚拟模型 "${modelId}"`, 'UNKNOWN_MODEL')
    }
    return model
  }

  const routeKey = (account, model) => JSON.stringify([account.id, model])

  async function inspectRoutes(model, settings, signal) {
    const accounts = new Map(settings.accounts.map(account => [account.id, account]))
    const routes = new Map()
    const llm = getLlm()
    for (const lane of [...model.lanes, ...(model.accelerators ?? [])]) {
      const account = accounts.get(lane.accountId)
      if (!account?.enabled || account.provider === 'account-relay') continue
      routes.set(routeKey(account, lane.upstreamModel), { account, lane })
    }
    await Promise.all(Array.from(routes.values(), async route => {
      if (route.account.kind !== 'native') {
        route.info = { context: { contextWindow: model.contextWindow }, defaultMaxTokens: model.maxTokens }
        return
      }
      try {
        route.info = await llm?.resolveModelInfo?.(route.account.provider, route.lane.upstreamModel, signal)
      } catch {
        // An unavailable source supplies no capability metadata.
      }
    }))
    if (signal?.aborted) throw abortError()
    return routes
  }

  function mappedEffort(route, entry) {
    const { account, lane, info } = route
    const override = entry.routes?.find(item => item.accountId === account.id && item.upstreamModel === lane.upstreamModel)
    if (account.kind !== 'native') return override?.effort
    const effort = override?.effort ?? entry.id
    return info?.reasoning?.efforts?.some(candidate => candidate.id === effort) ? effort : undefined
  }

  function reasoningEntries(model, routes) {
    if (model.reasoningMappings !== undefined) {
      return model.reasoningMappings.filter(entry => [...routes.values()].some(route => mappedEffort(route, entry) !== undefined))
    }
    const efforts = []
    for (const { info } of routes.values()) {
      const levels = info?.reasoning?.efforts ?? []
      for (const [index, level] of levels.entries()) {
        if (efforts.some(item => item.id === level.id)) continue
        const next = levels.slice(index + 1).find(item => efforts.some(existing => existing.id === item.id))
        const position = next === undefined ? efforts.length : efforts.findIndex(item => item.id === next.id)
        efforts.splice(position, 0, level)
      }
    }
    return efforts
  }

  async function resolveModel(provider, modelId, signal) {
    const settings = getSettings()
    const model = modelOf(provider, modelId, settings)
    const routes = await inspectRoutes(model, settings, signal)
    const limits = [...routes.values()].map(route => route.info)
    const windows = limits.map(limit => limit?.context?.contextWindow).filter(value => Number.isSafeInteger(value) && value > 0)
    const outputs = limits.map(limit => limit?.defaultMaxTokens).filter(value => Number.isSafeInteger(value) && value > 0)
    const efforts = reasoningEntries(model, routes)
    return {
      provider,
      id: model.id,
      name: model.label,
      description: `账号接力虚拟模型（${routes.size} 条线路）`,
      ...(windows.length > 0 ? { context: { contextWindow: Math.min(...windows) } } : {}),
      ...(outputs.length > 0 ? { defaultMaxTokens: Math.min(...outputs) } : {}),
      ...(efforts.length > 0 ? { reasoning: { efforts: efforts.map(({ id, name, description }) => ({ id, name, ...(description === undefined ? {} : { description }) })) } } : {}),
      inputModalities: limits.some(supportsImageInput) ? ['text', 'image'] : ['text'],
    }
  }

  async function listModels(provider) {
    return getSettings().models
      .filter(model => model.enabled)
      .map(model => ({
        provider,
        id: model.id,
        name: model.label,
        description: model.lanes.length === 0 ? '尚未配置线路' : `${model.lanes.length} 条有序线路`,
        badge: { text: { en: 'Relay', zh: '接力' }, tone: 'info' },
      }))
  }

  function toLlmError(error, fallbackCode = 'SERVER') {
    if (error?.failure !== undefined && typeof error.code === 'string') return error
    if (error?.name === 'AbortError') return abortError()
    return llmError('账号接力请求失败', fallbackCode)
  }

  async function* runNativeAttempt(lease, options, onDispatch) {
    const account = lease.account
    if (account.provider === 'account-relay') {
      throw withAction(
        llmError('账号接力不能把自身作为上游来源', 'INVALID_REQUEST'),
        { kind: 'ambiguous', failover: false },
      )
    }
    const llm = getLlm()
    if (llm === undefined || typeof llm.prepareCall !== 'function') {
      throw withAction(
        llmError('宿主没有可用的模型调用服务，无法复用 DSH 提供商', 'NO_ADAPTER'),
        { kind: 'ambiguous', failover: true },
      )
    }
    const controls = {
      ...typeof options.reasoningEffort === 'string' ? { reasoningEffort: options.reasoningEffort } : {},
      ...typeof options.temperature === 'number' ? { temperature: options.temperature } : {},
      ...typeof options.maxTokens === 'number' ? { maxTokens: options.maxTokens } : {},
      ...Array.isArray(options.stop) ? { stop: options.stop } : {},
    }
    let prepared
    try {
      prepared = await llm.prepareCall({
        provider: account.provider,
        model: lease.upstreamModel,
        ...controls,
      }, options.signal)
    } catch (error) {
      if (asAbort(error) || options.signal?.aborted) throw withAction(abortError(), { kind: 'cancel' })
      throw nativeAttemptError(account, nativeThrownFacts(error, true), 'prepare')
    }
    if (prepared?.config === undefined || typeof prepared.stream !== 'function') {
      throw nativeAttemptError(account, nativeFailureFacts({ code: 'INVALID_PREPARED_CALL' }), 'prepare')
    }
    if (!supportsImageInput(prepared) && hasRetainedImage(options.messages)) {
      throw withAction(llmError('该线路当前不支持图片输入', 'UNSUPPORTED_CONTENT'), {
        kind: 'request', failover: true, phase: 'prepare',
      })
    }

    const { provider, model } = prepared.config
    const nativeOptions = {
      ...options, provider, model, messages: restoreNativeReplay(options.messages, options.provider, prepared.config),
    }
    for (const key of ['reasoningEffort', 'temperature', 'maxTokens', 'stop']) {
      if (prepared.config[key] === undefined) delete nativeOptions[key]
      else nativeOptions[key] = prepared.config[key]
    }

    let emitted = false
    let finished = false
    const pending = []
    try {
      onDispatch()
      for await (const chunk of prepared.stream(nativeOptions)) {
        if (chunk.type === 'finish') finished = true
        if (chunk.type === 'finish' && (chunk.reason?.kind === 'error' || chunk.reason?.kind === 'aborted')) {
          if (chunk.reason.kind === 'aborted') {
            throw withAction(abortError(), { kind: 'cancel', afterOutput: emitted })
          }
          throw nativeAttemptError(account, nativeFailureFacts(chunk.reason.failure, true), 'terminal', emitted)
        }
        if (!emitted) {
          // A native provider may open an empty block before it reports a
          // stream failure. Keep bookkeeping private until there is output.
          const completedBlock = chunk.type === 'block-end'
            && (chunk.block.type !== 'text' && chunk.block.type !== 'reasoning' || !!chunk.block.text)
          if (chunk.type !== 'finish' && !completedBlock && chunk.type !== 'tool-call-delta'
            && !chunk.text && pending.length < 32) {
            pending.push(chunk)
            continue
          }
          emitted = true
          yield* pending.splice(0)
        }
        if (chunk.type === 'finish' && chunk.replayState !== undefined) {
          // DSH journals this response under the relay model. Keep the exact native
          // route so its adapter can reuse its own metadata on the next request.
          yield {
            ...chunk,
            replayState: {
              ...chunk.replayState,
              response: { kind: 'account-relay-native', version: 1, provider, model, nativeResponse: chunk.replayState.response },
            },
          }
        } else {
          yield chunk
        }
      }
      if (!finished) {
        throw nativeAttemptError(account, nativeFailureFacts({ code: 'STREAM_CLOSED' }), 'stream', emitted)
      }
      yield* pending
    } catch (error) {
      // A terminal failure we raised above already carries its sanitized action.
      if (error?.poolAction !== undefined) throw error
      if (asAbort(error) || options.signal?.aborted) throw withAction(abortError(), { kind: 'cancel', afterOutput: emitted })
      throw nativeAttemptError(account, nativeThrownFacts(error, true), 'stream', emitted)
    }
  }

  async function* runAttempt(lease, options, body, onDispatch, onResponse) {
    if ((lease.account.kind ?? 'manual') === 'native') {
      yield* runNativeAttempt(lease, options, onDispatch)
      return
    }
    const account = lease.account
    let apiKey = ''
    const credentials = getCredentials()
    if (account.credentialMode === 'managed') {
      if (credentials === undefined || typeof credentials.readRecord !== 'function') {
        throw withAction(
          llmError(`账号「${account.label}」的插件托管凭据无法读取：宿主缺少凭据记录服务`, 'MISSING_CREDENTIAL'),
          { kind: 'auth', failover: true },
        )
      }
      let record
      try {
        record = await credentials.readRecord(`dsh-account-relay/${account.id}`)
      } catch {
        throw withAction(
          llmError(`读取账号「${account.label}」的托管凭据失败（凭据服务返回错误）`, 'MISSING_CREDENTIAL'),
          { kind: 'auth', failover: true },
        )
      }
      if (record === undefined || record === null || record.kind !== 'api-key'
        || typeof record.key !== 'string' || record.key === '') {
        throw withAction(
          llmError(`账号「${account.label}」的插件托管凭据未配置`, 'MISSING_CREDENTIAL'),
          { kind: 'auth', failover: true },
        )
      }
      apiKey = record.key
    } else if (account.credentialRef !== '') {
      if (credentials === undefined || typeof credentials.resolve !== 'function') {
        throw withAction(
          llmError(`凭据引用「${account.credentialRef}」无法读取：宿主缺少凭据服务`, 'MISSING_CREDENTIAL'),
          { kind: 'auth', failover: true },
        )
      }
      let resolved
      try {
        resolved = await credentials.resolve(account.credentialRef)
      } catch {
        throw withAction(
          llmError(`读取凭据引用「${account.credentialRef}」失败（凭据服务返回错误）`, 'MISSING_CREDENTIAL'),
          { kind: 'auth', failover: true },
        )
      }
      if (resolved === undefined || typeof resolved.value !== 'string' || resolved.value === '') {
        throw withAction(
          llmError(`凭据引用「${account.credentialRef}」未配置或为空`, 'MISSING_CREDENTIAL'),
          { kind: 'auth', failover: true },
        )
      }
      apiKey = resolved.value
    }

    let response
    try {
      onDispatch()
      ;({ response } = await attempt({
        baseURL: account.baseURL,
        apiKey,
        protocol: account.protocol,
        sessionId: lease.sessionId,
        accountId: account.id,
        body,
        signal: options.signal,
      }))
    } catch (error) {
      if (asAbort(error) || options.signal?.aborted) throw withAction(abortError(), { kind: 'cancel' })
      if (error?.poolAction !== undefined) throw error
      if (CONNECTION_NOT_ESTABLISHED.has(error?.cause?.code ?? error?.code)) {
        throw withAction(llmError('无法连接上游', 'TRANSPORT'), { kind: 'transport', failover: true, submission: 'not_sent' })
      }
      // A dropped connection can leave the original request in flight.
      throw withAction(llmError('连接上游失败（未收到明确响应）', 'TRANSPORT'), { kind: 'ambiguous' })
    }

    onResponse(response.status)
    if (!response.ok) {
      let text = ''
      try {
        text = await response.text()
      } catch {
        // Status alone remains authoritative.
      }
      const failure = classifyHttpFailure(response.status, text, response.headers)
      const error = llmError(failure.message, failure.code, {
        ...failure.status === undefined ? {} : { status: failure.status },
      })
      throw withAction(error, {
        kind: failure.kind,
        status: failure.status,
        wireStatus: response.status,
        retryAfterMs: failure.retryAfterMs,
        failover: failure.failover,
      })
    }

    if (response.body === null) {
      throw withAction(llmError('上游没有返回响应体', 'EMPTY_RESPONSE'), {
        kind: 'ambiguous', status: response.status, wireStatus: response.status, phase: 'stream',
      })
    }

    const contentType = response.headers.get('content-type') ?? ''
    let emitted = false
    try {
      if (contentType.includes('text/event-stream')) {
        for await (const chunk of translateChatEvents(sseEvents(response))) {
          if (nativeVisibleChunk(chunk)) emitted = true
          yield chunk
        }
      } else {
        let json
        try {
          json = await response.json()
        } catch {
          throw llmError('上游响应不是有效 JSON', 'MALFORMED_RESPONSE')
        }
        for await (const chunk of translateChatEvents(jsonCompletionEvents(json))) {
          if (nativeVisibleChunk(chunk)) emitted = true
          yield chunk
        }
      }
    } catch (error) {
      if (asAbort(error) || options.signal?.aborted) throw withAction(abortError(), { kind: 'cancel', afterOutput: emitted })
      if (error?.failure !== undefined) {
        const facts = nativeFailureFacts({ ...error.failure, status: response.status })
        throw withAction(error, {
          ...facts.action, status: response.status, wireStatus: response.status, phase: 'stream',
          failover: !emitted && facts.replayable, afterOutput: emitted,
        })
      }
      throw withAction(
        llmError(`响应流提前关闭（HTTP ${response.status}）`, 'STREAM_CLOSED', { status: response.status }),
        { kind: 'transport', status: response.status, wireStatus: response.status, phase: 'stream', afterOutput: emitted },
      )
    }
  }

  async function* stream(options) {
    const provider = options.provider
    const settings = getSettings()
    const model = modelOf(provider, options.model, settings)
    if (!model.enabled) throw llmError(`虚拟模型「${model.label}」已停用`, 'MODEL_UNSUPPORTED')
    if (model.lanes.length === 0 && (model.accelerators ?? []).length === 0) {
      throw llmError(`虚拟模型「${model.label}」还没有配置线路；请在「账号接力」面板添加账号与线路`, 'INVALID_REQUEST')
    }
    const requiresImage = hasRetainedImage(options.messages)
    const hasEffort = typeof options.reasoningEffort === 'string'
    let compatibleRoutes
    let capabilityRevision = 0
    const refreshRoutes = async snapshot => {
      const revision = ++capabilityRevision
      const configured = modelOf(provider, options.model, snapshot)
      const routes = await inspectRoutes(configured, snapshot, options.signal)
      const entry = hasEffort ? reasoningEntries(configured, routes).find(item => item.id === options.reasoningEffort) : undefined
      const compatible = new Map()
      for (const [key, route] of routes) {
        if (requiresImage && !supportsImageInput(route.info)) continue
        const effort = entry === undefined ? undefined : mappedEffort(route, entry)
        if (!hasEffort || effort !== undefined) compatible.set(key, effort)
      }
      if (compatible.size === 0) {
        if (requiresImage) {
          throw llmError(hasEffort ? '没有线路同时支持图片和所选推理档位' : '没有已启用的线路支持图片输入', 'UNSUPPORTED_CONTENT')
        }
        throw llmError('没有线路支持本会话选择的推理档位', 'INVALID_REQUEST')
      }
      if (revision === capabilityRevision) compatibleRoutes = compatible
    }
    if (requiresImage || hasEffort) {
      let snapshot = settings
      while (true) {
        await refreshRoutes(snapshot)
        const current = getSettings()
        if (current === snapshot) break
        snapshot = current
      }
    }
    const sessionId = options.sessionId === undefined ? '' : String(options.sessionId)
    const exclude = new Set()
    const maxAttempts = Math.max(1, model.lanes.length + (model.accelerators ?? []).length)
    let lastFailure = null
    let recoveringFrom
    let pinnedAccountId
    let baseRetries = 0
    let transportRetries = 0
    const retriedAccelerators = new Set()
    const traceId = randomUUID()
    let attempt = 0
    let lastAttempt
    const recordAttempt = (source, decision, extra = {}) => {
      try {
        recordFailure({
          at: Date.now(),
          traceId,
          sessionId,
          relayModelId: model.id,
          attempt,
          ...source,
          decision,
          ...extra,
          billing: source.submission === 'not_sent' ? 'not_sent' : 'unverified',
        })
      } catch {
        // Recording must not prevent recovery.
      }
    }
    const recordQueueEnd = (decision, routeCode) => {
      if (lastAttempt === undefined) return
      recordAttempt({
        phase: 'queue',
        accountLabel: lastAttempt.accountLabel,
        submission: 'not_sent',
      }, decision, { attempt: undefined, routeCode })
    }

    for (let index = 0; index < maxAttempts; index += 1) {
      const retryPinnedAccountId = pinnedAccountId
      const routeFilter = compatibleRoutes === undefined && retryPinnedAccountId === undefined
        ? undefined
        : (account, lane) => (retryPinnedAccountId === undefined || account.id === retryPinnedAccountId)
            && (compatibleRoutes === undefined || compatibleRoutes.has(routeKey(account, lane.upstreamModel)))
      let lease
      try {
        lease = await pool.acquire({
          modelId: model.id,
          sessionId,
          retryAccountId: recoveringFrom,
          exclude,
          allowsRoute: routeFilter,
          refreshRoutes: compatibleRoutes === undefined ? undefined : refreshRoutes,
          signal: options.signal,
        })
      } catch (error) {
        const cancelled = asAbort(error) || options.signal?.aborted
        if (cancelled || error?.code === 'POOL_CLOSED') {
          recordQueueEnd(cancelled ? 'cancelled' : 'queue_closed')
          if (cancelled) throw abortError()
          throw llmError(error.message, 'POOL_CLOSED')
        }
        if (error?.code === 'ACCOUNT_UNAVAILABLE' && typeof error.details?.accountId === 'string') {
          // The lane this request waited on became unavailable (for example a
          // quota rejection from another request). Exclude it and let another
          // lane try within the same request.
          exclude.add(error.details.accountId)
          if (index + 1 < maxAttempts) continue
        }
        if (lastFailure !== null) {
          recordQueueEnd('no_route', safeFailureCode(error?.code))
          throw lastFailure
        }
        if (error?.code === 'SATURATED' || error?.code === 'ACCOUNT_UNAVAILABLE') {
          throw llmError(error.message, 'RATE_LIMIT', { ...error.details })
        }
        throw toLlmError(error, 'SERVER')
      }

      if (recoveringFrom !== undefined && recoveringFrom !== lease.accountId) exclude.add(recoveringFrom)
      recoveringFrom = undefined
      pinnedAccountId = undefined
      attempt += 1
      const source = { accountId: lease.accountId, accountLabel: lease.account.label, upstreamModel: lease.upstreamModel }
      let dispatched = false
      let receivedOutput = false
      let terminal
      let responseStatus
      let settled = false

      const recordCompletion = () => recordAttempt({
        ...source,
        submission: 'submitted',
        ...(responseStatus === undefined ? {} : { status: responseStatus, statusSource: 'response' }),
      }, lastAttempt === undefined ? 'completed' : 'recovered')
      const recordCancellation = action => {
        const status = responseStatus ?? observedHttpStatus(action?.wireStatus)
        const submission = !dispatched || action?.submission === 'not_sent'
          ? 'not_sent'
          : status !== undefined || receivedOutput ? 'submitted' : 'unknown'
        recordAttempt({
          ...source,
          submission,
          afterOutput: receivedOutput,
          ...(status === undefined ? {} : { status, statusSource: 'response' }),
        }, 'cancelled')
      }
      try {
        if (lease.reachabilitySettled !== null) await lease.reachabilitySettled
        if (options.signal?.aborted) throw withAction(abortError(), { kind: 'cancel' })
        const routeOptions = !hasEffort ? options : {
          ...options, reasoningEffort: compatibleRoutes.get(routeKey(lease.account, lease.upstreamModel)),
        }
        const body = (lease.account.kind ?? 'manual') === 'native'
          ? null
          : buildChatRequest(routeOptions, lease.upstreamModel)
        const onDispatch = () => {
          const currentSettings = getSettings()
          const currentAccount = currentSettings.accounts.find(account => account.id === lease.accountId)
          const currentModel = currentSettings.models.find(candidate => candidate.id === lease.modelId)
          if (!currentAccount?.enabled || !currentModel?.enabled
            || ![...currentModel.lanes, ...(currentModel.accelerators ?? [])].some(lane =>
              lane.accountId === lease.accountId && lane.upstreamModel === lease.upstreamModel)) {
            throw withAction(llmError('线路已暂停或移除', 'ACCOUNT_UNAVAILABLE'), {
              kind: 'request', failover: true, phase: 'prepare',
            })
          }
          if (options.signal?.aborted) throw withAction(abortError(), { kind: 'cancel' })
          dispatched = true
          try {
            recordDispatch({
              ...source, at: Date.now(), traceId, sessionId, relayModelId: model.id, attempt,
              reason: attempt > 1 ? 'fallback' : lease.routeReason,
            })
          } catch {
            try { log('无法保存线路切换记录') } catch { /* Diagnostics must not stop dispatch. */ }
          }
        }
        for await (const chunk of runAttempt(lease, routeOptions, body, onDispatch, status => {
          responseStatus = observedHttpStatus(status)
        })) {
          if (
            chunk.type === 'tool-call-delta'
            || (chunk.type === 'text-delta' || chunk.type === 'reasoning-delta') && !!chunk.text
            || chunk.type === 'block-end' && (chunk.block?.type === 'tool-call' || !!chunk.block?.text)
          ) {
            receivedOutput = true
          }
          if (chunk.type === 'finish') {
            terminal = chunk
            break
          }
          yield chunk
        }
        pool.report(lease, { kind: 'success' })
        settled = true
        recordCompletion()
      } catch (error) {
        settled = true
        const action = error?.poolAction ?? { kind: 'ambiguous' }
        if (action.kind === 'cancel' || options.signal?.aborted) {
          pool.report(lease, { kind: 'cancel', submission: dispatched ? undefined : 'not_sent' })
          recordCancellation(action)
          throw abortError()
        }
        const submission = !dispatched || action.submission === 'not_sent' ? 'not_sent'
          : action.wireStatus !== undefined || action.afterOutput === true ? 'submitted' : 'unknown'
        lastAttempt = {
          ...source, phase: action.phase ?? 'request',
          code: safeFailureCode(error?.code) ?? 'UNKNOWN',
          upstreamCode: safeFailureCode(action.upstreamCode),
          status: observedHttpStatus(action.status),
          ...(action.status === undefined ? {} : { statusSource: action.wireStatus === undefined ? 'hint' : 'response' }),
          detailCode: safeFailureCode(action.detailCode),
          afterOutput: action.afterOutput === true,
          submission,
          capacity: lease.failureCapacity,
        }
        const explicitRejection = action.kind !== 'transport' && !NATIVE_TRANSPORT_FAILURES.has(action.upstreamCode)
          && (httpStatus(action.wireStatus) !== undefined
            || action.wireStatus === undefined && EXPLICIT_NATIVE_REJECTIONS.has(action.upstreamCode))
        const replayAllowed = action.failover === true && action.afterOutput !== true
          && (submission === 'not_sent' || explicitRejection)
        const isTransportFailure = action.kind === 'transport'
          || NATIVE_TRANSPORT_FAILURES.has(error?.code)
          || NATIVE_TRANSPORT_FAILURES.has(action.upstreamCode)
        const currentSettings = getSettings()
        const maxTransportRetries = currentSettings.transportRetryAttempts ?? DEFAULT_TRANSPORT_RETRY_ATTEMPTS
        const transportIntervalMs = currentSettings.transportRetryIntervalMs ?? DEFAULT_TRANSPORT_RETRY_INTERVAL_MS
        const canTransportRetry = !DSH_REPAIR_CODES.has(error?.code)
          && action.afterOutput !== true
          && isTransportFailure
          && transportRetries < maxTransportRetries
        const baseRetriesConfigured = currentSettings.baseRetryAttempts ?? DEFAULT_BASE_RETRY_ATTEMPTS
        const canAccelRetry = lease.role === 'accelerator' && !retriedAccelerators.has(lease.accountId)
          && (action.kind === 'server' || action.kind === 'rate-limit' || action.kind === 'transport'
            || action.kind === 'ambiguous' && action.status === undefined)
        const expectedTransportDelay = canTransportRetry && (!replayAllowed
          || (index + 1 >= maxAttempts && !canAccelRetry && (lease.role !== 'base' || baseRetriesConfigured === 0)))
        const retryBase = pool.report(lease, {
          kind: action.kind,
          status: action.status,
          retryAfterMs: action.retryAfterMs,
          message: error?.failure?.message ?? '账号接力请求失败',
          code: error?.code,
          ...(expectedTransportDelay ? { transportRetryDelayMs: transportIntervalMs } : {}),
        })
        lastAttempt = {
          ...lastAttempt,
          capacity: lease.failureCapacity,
        }
        if (replayAllowed) {
          lastFailure = toLlmError(error, 'SERVER')
          if (retryBase && baseRetries < (currentSettings.baseRetryAttempts ?? DEFAULT_BASE_RETRY_ATTEMPTS)) {
            recordAttempt(lastAttempt, 'retry_regular')
            baseRetries += 1
            recoveringFrom = lease.accountId
            index -= 1
            continue
          }
          const transientFast = action.kind === 'server' || action.kind === 'rate-limit' || action.kind === 'transport'
            || action.kind === 'ambiguous' && action.status === undefined
          if (lease.role === 'accelerator' && transientFast && !retriedAccelerators.has(lease.accountId)) {
            recordAttempt(lastAttempt, 'retry_fast')
            retriedAccelerators.add(lease.accountId)
            recoveringFrom = lease.accountId
            index -= 1
            continue
          }
          if (index + 1 < maxAttempts) {
            recordAttempt(lastAttempt, 'try_next')
            exclude.add(lease.accountId)
            continue
          }
        }
        if (canTransportRetry) {
          lastFailure = toLlmError(error, 'SERVER')
          recordAttempt(lastAttempt, 'retry_transport')
          transportRetries += 1
          recoveringFrom = lease.accountId
          if (submission !== 'not_sent') pinnedAccountId = lease.accountId
          index -= 1
          continue
        }
        if (action.afterOutput !== true && submission !== 'not_sent' && !explicitRejection
          && !DSH_REPAIR_CODES.has(error?.code)) {
          recordAttempt(lastAttempt, 'submission_uncertain')
          const failure = toLlmError(error, 'SERVER')
          const detail = submission === 'submitted' ? '已收到上游响应，处理结果未确认' : '请求提交状态未知'
          throw llmError(`${failure.failure.message}。${detail}，已停止自动重试。`, failure.code, {
            ...(lastAttempt.status === undefined ? {} : { status: lastAttempt.status }),
          })
        }
        recordAttempt(lastAttempt, action.afterOutput === true ? 'partial_output'
          : DSH_REPAIR_CODES.has(error?.code) ? 'request_rejected'
            : replayAllowed ? 'attempts_exhausted' : 'no_safe_retry')
        throw toLlmError(error, 'SERVER')
      } finally {
        // A consumer may close the iterator while it is suspended at a yield.
        try {
          if (!settled) recordCancellation()
        } finally {
          lease.release()
        }
      }
      // The host may stop pulling immediately after it receives the terminal
      // chunk. Close the upstream iterator and settle the lease first.
      if (terminal !== undefined) yield terminal
      return
    }
    throw lastFailure ?? llmError('账号接力没有可用的上游线路', 'RATE_LIMIT')
  }

  return {
    providerInfo(provider) {
      return { id: provider, name: '账号接力' }
    },
    providerRetryPolicy() {
      // Failures are already classified per attempt; re-running the stream outside
      // the arbiter would duplicate a request whose delivery is unknown.
      return {
        mode: 'normal',
        maxRetries: 0,
        retryableCodes: ['RATE_LIMIT'],
        backoff: { initialDelayMs: 500, maxDelayMs: 1000, jitterRatio: 0 },
      }
    },
    imageRequestPricing() {
      // The pool selects an upstream at dispatch. No single provider price
      // applies to the virtual model, so use the host's neutral estimate.
      return undefined
    },
    imageRequestTarget(_provider, _model, image) {
      return { width: image.width, height: image.height, maxImageBytes: image.bytes, imageTargetBytes: image.bytes }
    },
    listModels,
    resolveModel,
    async prepareCall(provider, modelId, signal) {
      if (signal?.aborted) throw abortError()
      return { model: await resolveModel(provider, modelId, signal), stream: options => stream(options) }
    },
    stream,
  }
}

function withAction(error, action) {
  error.poolAction = action
  return error
}
