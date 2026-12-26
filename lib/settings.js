/**
 * Account Relay settings: the durable shape, validation, safe defaults and the
 * profile-independent settings store.
 *
 * The store keeps only credential references (POSIX-style names such as
 * UPSTREAM_API_KEY) or a marker that the plugin owns the secret as a DSH
 * credential record. No secret value is ever read, written or echoed here.
 */

import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

export const PROVIDER_ID = 'account-relay'
export const DISPLAY_NAME = '账号接力'
export const SETTINGS_VERSION = 1

/** Default protection window before a session leaves an overflow route. */
export const DEFAULT_SWITCH_BACK_MS = 300000
export const DEFAULT_BASE_RETRY_INTERVAL_MS = 30000
export const DEFAULT_BASE_RETRY_ATTEMPTS = 10
export const DEFAULT_BASE_REACHABILITY_INTERVAL_MS = 60000
export const DEFAULT_TRANSPORT_RETRY_INTERVAL_MS = 10000
export const DEFAULT_TRANSPORT_RETRY_ATTEMPTS = 0

/** Overflow behaviour per virtual model. */
export const OVERFLOW_MODES = Object.freeze(['wait', 'fallback', 'priority'])
export const PROTOCOLS = Object.freeze(['openai-chat', 'opencode-go'])
export const CREDENTIAL_MODES = Object.freeze(['managed', 'external'])

/** Default Chat Completions base URL for an OpenCode Go account. */
export const OPENCODE_GO_BASE_URL = 'https://opencode.ai/inference/go/openai/v1'
const ID_RE = /^[a-z][a-z0-9-]{0,47}$/
const PROVIDER_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/
const CREDENTIAL_REF_RE = /^[A-Za-z_][A-Za-z0-9_]*$/
const SESSION_ID_RE = /^[A-Za-z0-9_.:-]{1,128}$/

/** Resolve the DSH home the same way the shipped packages do. */
export function resolveDshHome(env = process.env) {
  const configured = typeof env.DSH_HOME === 'string' && env.DSH_HOME.trim() !== '' ? env.DSH_HOME.trim() : ''
  return configured === '' ? path.join(os.homedir(), '.dsh') : configured
}

/** Path of the plugin's own durable settings file. */
export function settingsPath(env = process.env) {
  return path.join(resolveDshHome(env), 'data', 'account-relay', 'settings.json')
}

function clone(value) {
  return JSON.parse(JSON.stringify(value))
}

/** The two example virtual models are visible before any account exists. */
export function defaultSettings() {
  return {
    version: SETTINGS_VERSION,
    switchBackMs: DEFAULT_SWITCH_BACK_MS,
    baseRetryIntervalMs: DEFAULT_BASE_RETRY_INTERVAL_MS,
    baseRetryAttempts: DEFAULT_BASE_RETRY_ATTEMPTS,
    baseReachabilityIntervalMs: DEFAULT_BASE_REACHABILITY_INTERVAL_MS,
    transportRetryIntervalMs: DEFAULT_TRANSPORT_RETRY_INTERVAL_MS,
    transportRetryAttempts: DEFAULT_TRANSPORT_RETRY_ATTEMPTS,
    accounts: [],
    models: [{
      id: 'relay-auto',
      label: '账号接力 · 自动',
      enabled: true,
      contextWindow: 128000,
      maxTokens: 8192,
      lanes: [],
      accelerators: [],
      prioritySessions: [],
    }],
  }
}

function stringField(value, fallback = '') {
  return typeof value === 'string' ? value.trim() : fallback
}

function boundedInt(value, fallback, min, max) {
  const number = typeof value === 'number' ? value : Number(value)
  if (!Number.isFinite(number)) return fallback
  return Math.min(max, Math.max(min, Math.round(number)))
}

function normalizeLane(raw, errors, where, index) {
  if (typeof raw !== 'object' || raw === null) {
    errors.push(`${where}: 线路必须是对象`)
    return null
  }
  const accountId = stringField(raw.accountId)
  const upstreamModel = stringField(raw.upstreamModel)
  if (accountId === '') errors.push(`${where}: 线路缺少账号`)
  if (upstreamModel === '') errors.push(`${where}: 线路缺少上游模型 ID`)
  // An older document has no tier: each position is its own priority group,
  // preserving the old strict order. Explicit tiers may tie lanes together.
  let tier = typeof raw.tier === 'number' ? raw.tier : Number(raw.tier)
  if (raw.tier === undefined || raw.tier === null) tier = index + 1
  if (!Number.isInteger(tier) || tier < 1) {
    errors.push(`${where}: 优先组必须是大于等于 1 的整数`)
    tier = index + 1
  }
  return { accountId, upstreamModel, tier }
}

function normalizeReasoningMappings(raw, lanes, errors, where) {
  if (raw === undefined) return undefined
  if (!Array.isArray(raw)) {
    errors.push(`${where}：推理档位映射必须是列表`)
    return undefined
  }
  const ids = new Set()
  return raw.flatMap(entry => {
    const id = stringField(entry?.id)
    const name = stringField(entry?.name)
    if (id === '' || id.length > 128 || name === '' || name.length > 80 || ids.has(id) || !Array.isArray(entry.routes)) {
      errors.push(`${where}：请为每个推理档位填写不同的标识和名称`)
      return []
    }
    ids.add(id)
    const seen = new Set()
    const routes = entry.routes.flatMap(mapping => {
      const accountId = stringField(mapping?.accountId)
      const upstreamModel = stringField(mapping?.upstreamModel)
      const effort = stringField(mapping?.effort)
      if (!lanes.some(lane => lane.accountId === accountId && lane.upstreamModel === upstreamModel)) return []
      const key = JSON.stringify([accountId, upstreamModel])
      if (effort === '' || effort.length > 128 || seen.has(key)) {
        errors.push(`${where}：推理强度映射无效或重复`)
        return []
      }
      seen.add(key)
      return [{ accountId, upstreamModel, effort }]
    })
    return [{ id, name, routes }]
  })
}

/** Concurrency is a positive integer, or null for plugin-local unlimited. */
function normalizeConcurrency(value, errors, where) {
  if (value === null) return null
  if (value === undefined) return 1
  const number = typeof value === 'number' ? value : Number(value)
  if (!Number.isInteger(number) || number < 1 || number > 64) {
    errors.push(`${where}: 并发必须是 1..64 的整数或 null`)
    return 1
  }
  return number
}

/**
 * Validate and normalize one raw settings document.
 * @param {unknown} raw candidate document.
 * @returns {{ ok: boolean, settings?: object, errors: string[] }}
 */
export function validateSettings(raw) {
  const errors = []
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) {
    return { ok: false, errors: ['设置必须是 JSON 对象'] }
  }

  const accounts = []
  const accountIds = new Set()
  const rawAccounts = Array.isArray(raw.accounts) ? raw.accounts : []
  for (const [index, candidate] of rawAccounts.entries()) {
    const where = `账号 #${index + 1}`
    if (typeof candidate !== 'object' || candidate === null) {
      errors.push(`${where}: 必须是对象`)
      continue
    }
    const kind = stringField(candidate.kind, 'manual')
    if (kind !== 'manual' && kind !== 'native') {
      errors.push(`${where}: 来源类型必须是 manual 或 native`)
      continue
    }
    if (kind === 'native') {
      const provider = stringField(candidate.provider)
      if (!PROVIDER_RE.test(provider)) {
        errors.push(`${where}: DSH 提供商标识无效`)
        continue
      }
      if (provider === PROVIDER_ID) {
        errors.push(`${where}: 不能把「账号接力」自己作为上游来源`)
        continue
      }
      const id = `native:${provider}`
      if (accountIds.has(id)) {
        errors.push(`${where}: DSH 提供商 "${provider}" 重复`)
        continue
      }
      const suppliedId = stringField(candidate.id)
      if (suppliedId !== '' && suppliedId !== id) {
        errors.push(`${where}: 原生来源的 ID 必须是 "${id}"`)
      }
      accountIds.add(id)
      const label = stringField(candidate.label)
      if (label === '') errors.push(`${where}: 名称不能为空`)
      accounts.push({
        id,
        label,
        enabled: candidate.enabled !== false,
        kind: 'native',
        provider,
        concurrency: normalizeConcurrency(candidate.concurrency, errors, where),
      })
      continue
    }

    const id = stringField(candidate.id)
    if (!ID_RE.test(id)) errors.push(`${where}: ID 只能是小写字母开头的 kebab-case`)
    else if (accountIds.has(id)) errors.push(`${where}: ID "${id}" 重复`)
    accountIds.add(id)

    const label = stringField(candidate.label)
    if (label === '') errors.push(`${where}: 名称不能为空`)

    const protocol = stringField(candidate.protocol, 'openai-chat')
    if (!PROTOCOLS.includes(protocol)) errors.push(`${where}: 协议必须是 ${PROTOCOLS.join(' / ')}`)

    const baseURL = stringField(candidate.baseURL)
    if (baseURL === '' && candidate.enabled !== false) errors.push(`${where}: Base URL 不能为空`)
    if (baseURL !== '') {
      let parsed
      try {
        parsed = new URL(baseURL)
      } catch {
        errors.push(`${where}: Base URL 不是有效 URL`)
      }
      if (parsed !== undefined && parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
        errors.push(`${where}: Base URL 只支持 http/https`)
      }
    }

    const rawRef = stringField(candidate.credentialRef)
    // Compatibility: an older document has no mode. A named reference is an
    // external reference; an empty one is an external reference with no key.
    const credentialMode = stringField(candidate.credentialMode, 'external')
    if (!CREDENTIAL_MODES.includes(credentialMode)) {
      errors.push(`${where}: 凭据来源必须是 ${CREDENTIAL_MODES.join(' / ')}`)
    }
    if (credentialMode === 'managed' && rawRef !== '') {
      errors.push(`${where}: 插件托管凭据不能同时填写外部引用`)
    }
    if (credentialMode === 'external' && rawRef !== '' && !CREDENTIAL_REF_RE.test(rawRef)) {
      errors.push(`${where}: 外部凭据引用必须是 POSIX 环境变量风格（如 UPSTREAM_API_KEY）`)
    }

    accounts.push({
      id,
      label,
      enabled: candidate.enabled !== false,
      kind: 'manual',
      protocol,
      baseURL,
      credentialMode,
      credentialRef: credentialMode === 'managed' ? '' : rawRef,
      concurrency: normalizeConcurrency(candidate.concurrency, errors, where),
    })
  }

  // Root-level prioritySessions is historical input only. A model's own list
  // is authoritative and may differ from another model for the same session.
  const legacyPrioritySessions = []
  const rawLegacyPriority = Array.isArray(raw.prioritySessions) ? raw.prioritySessions : []
  for (const [index, value] of rawLegacyPriority.entries()) {
    const sessionId = stringField(value)
    if (!SESSION_ID_RE.test(sessionId)) {
      errors.push(`历史优先会话 #${index + 1}: 不是有效的会话 ID`)
      continue
    }
    if (!legacyPrioritySessions.includes(sessionId)) legacyPrioritySessions.push(sessionId)
  }

  const models = []
  const modelIds = new Set()
  const rawModels = Array.isArray(raw.models) ? raw.models : []
  for (const [index, candidate] of rawModels.entries()) {
    const where = `虚拟模型 #${index + 1}`
    if (typeof candidate !== 'object' || candidate === null) {
      errors.push(`${where}: 必须是对象`)
      continue
    }
    const id = stringField(candidate.id)
    if (!ID_RE.test(id)) errors.push(`${where}: ID 只能是小写字母开头的 kebab-case`)
    else if (modelIds.has(id)) errors.push(`${where}: ID "${id}" 重复`)
    modelIds.add(id)

    const label = stringField(candidate.label)
    if (label === '') errors.push(`${where}: 名称不能为空`)

    // Legacy input only: accepted for migration, never written back or used by
    // the scheduler. A missing mode marks a new document.
    const legacyMode = stringField(candidate.overflowMode)
    if (legacyMode !== '' && !OVERFLOW_MODES.includes(legacyMode)) {
      errors.push(`${where}: 满载行为必须是 ${OVERFLOW_MODES.join(' / ')}`)
    }

    const lanes = []
    const rawLanes = Array.isArray(candidate.lanes) ? candidate.lanes : []
    for (const [laneIndex, lane] of rawLanes.entries()) {
      const normalized = normalizeLane(lane, errors, `${where} 线路 #${laneIndex + 1}`, laneIndex)
      if (normalized !== null) {
        if (normalized.accountId !== '' && !accountIds.has(normalized.accountId)) {
          errors.push(`${where} 线路 #${laneIndex + 1}: 账号 "${normalized.accountId}" 不存在`)
        }
        lanes.push(normalized)
      }
    }

    // Compatibility: an older document stores one `accelerator` object.
    const rawAccelerators = Array.isArray(candidate.accelerators)
      ? candidate.accelerators
      : candidate.accelerator === null || candidate.accelerator === undefined
        ? []
        : [candidate.accelerator]
    const accelerators = []
    for (const [laneIndex, lane] of rawAccelerators.entries()) {
      const normalized = normalizeLane(lane, errors, `${where} 加速候补 #${laneIndex + 1}`, laneIndex)
      if (normalized !== null) {
        if (normalized.accountId !== '' && !accountIds.has(normalized.accountId)) {
          errors.push(`${where} 加速候补 #${laneIndex + 1}: 账号 "${normalized.accountId}" 不存在`)
        }
        accelerators.push(normalized)
      }
    }

    const explicitPriority = Array.isArray(candidate.prioritySessions)
    const prioritySessions = explicitPriority
      ? []
      : legacyMode === 'priority' && accelerators.length > 0
        ? [...legacyPrioritySessions]
        : []
    if (explicitPriority) {
      for (const [priorityIndex, value] of candidate.prioritySessions.entries()) {
        const sessionId = stringField(value)
        if (!SESSION_ID_RE.test(sessionId)) {
          errors.push(`${where} 优先会话 #${priorityIndex + 1}: 不是有效的会话 ID`)
          continue
        }
        if (!prioritySessions.includes(sessionId)) prioritySessions.push(sessionId)
      }
    }

    const reasoningMappings = normalizeReasoningMappings(candidate.reasoningMappings, [...lanes, ...accelerators], errors, where)
    models.push({
      id,
      label,
      enabled: candidate.enabled !== false,
      contextWindow: boundedInt(candidate.contextWindow, 128000, 1024, 4000000),
      maxTokens: boundedInt(candidate.maxTokens, 8192, 1, 262144),
      lanes,
      accelerators,
      prioritySessions,
      ...(reasoningMappings === undefined ? {} : { reasoningMappings }),
    })
  }

  if (errors.length > 0) return { ok: false, errors }
  return {
    ok: true,
    errors: [],
    settings: {
      version: SETTINGS_VERSION,
      switchBackMs: boundedInt(raw.switchBackMs, DEFAULT_SWITCH_BACK_MS, 0, 600000),
      baseRetryIntervalMs: boundedInt(raw.baseRetryIntervalMs, DEFAULT_BASE_RETRY_INTERVAL_MS, 1000, 600000),
      baseRetryAttempts: boundedInt(raw.baseRetryAttempts, DEFAULT_BASE_RETRY_ATTEMPTS, 0, 100),
      baseReachabilityIntervalMs: boundedInt(raw.baseReachabilityIntervalMs, DEFAULT_BASE_REACHABILITY_INTERVAL_MS, 1000, 3600000),
      transportRetryIntervalMs: boundedInt(raw.transportRetryIntervalMs, DEFAULT_TRANSPORT_RETRY_INTERVAL_MS, 1000, 600000),
      transportRetryAttempts: boundedInt(raw.transportRetryAttempts, DEFAULT_TRANSPORT_RETRY_ATTEMPTS, 0, 100),
      accounts,
      models,
    },
  }
}

/** Read, validate and merge a document; invalid input yields defaults plus an error. */
export function fromRaw(raw) {
  const result = validateSettings(raw)
  if (result.ok) return { settings: result.settings, errors: [] }
  return { settings: defaultSettings(), errors: result.errors }
}

/** A small atomic JSON store; writes are serialized by the caller. */
export class SettingsStore {
  constructor(file = settingsPath()) {
    this.file = file
    this.lastWritten = ''
  }

  load() {
    try {
      const text = fs.readFileSync(this.file, 'utf8')
      this.lastWritten = text
      return fromRaw(JSON.parse(text))
    } catch (error) {
      if (error?.code === 'ENOENT') return { settings: defaultSettings(), errors: [] }
      return { settings: defaultSettings(), errors: [`读取设置失败：${error instanceof Error ? error.message : String(error)}`] }
    }
  }

  /** Persist a validated document. Throws when the write cannot complete. */
  save(settings) {
    const result = validateSettings(settings)
    if (!result.ok) {
      const error = new Error(`设置校验失败：${result.errors.join('；')}`)
      error.code = 'INVALID_SETTINGS'
      error.errors = result.errors
      throw error
    }
    fs.mkdirSync(path.dirname(this.file), { recursive: true })
    const text = `${JSON.stringify(result.settings, null, 2)}\n`
    const temporary = `${this.file}.${process.pid}.${Date.now()}.tmp`
    fs.writeFileSync(temporary, text, 'utf8')
    fs.renameSync(temporary, this.file)
    this.lastWritten = text
    return result.settings
  }
}

/** Detached copy for responses: settings never contain secrets, but never hand out the live object. */
export function publicSettings(settings) {
  return clone(settings)
}
