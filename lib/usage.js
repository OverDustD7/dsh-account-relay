/**
 * Read-only, cached quota observations.
 *
 * OpenCode Go publishes `GET /inference/go/v1/usage` with rolling / weekly /
 * monthly meters. Probing is asynchronous, single-flight per account, cached,
 * and never awaited by a real chat request. Go's "Extra Usage" can let a
 * request through after the plan meters are exhausted, so a non-ok meter is
 * shown as a warning and an explicit 402 from inference is what actually gates
 * the account.
 */

const DEFAULT_TIMEOUT_MS = 8000
const STALE_MS = 30000

/** Derive the usage endpoint for an OpenCode Go account. */
export function usageUrlFor(account) {
  try {
    const parsed = new URL(account.baseURL)
    if (parsed.hostname === 'opencode.ai' || parsed.hostname.endsWith('.opencode.ai')) {
      return 'https://opencode.ai/inference/go/v1/usage'
    }
    const path = parsed.pathname.replace(/\/openai\/v1\/?$/u, '/v1').replace(/\/+$/u, '')
    return `${parsed.origin}${path}/usage`
  } catch {
    return undefined
  }
}

function normalizeMeter(meter) {
  if (typeof meter !== 'object' || meter === null) return null
  return {
    status: typeof meter.status === 'string' ? meter.status : 'unknown',
    percent: Number.isFinite(meter.percent) ? Math.min(100, Math.max(0, meter.percent)) : null,
    resetsAt: typeof meter.resetsAt === 'string' ? meter.resetsAt : null,
  }
}

/** Keep only the documented three meters. */
export function normalizeUsage(payload) {
  const usage = payload?.usage ?? payload
  if (typeof usage !== 'object' || usage === null) return null
  const result = {}
  for (const key of ['rolling', 'weekly', 'monthly']) {
    const meter = normalizeMeter(usage[key])
    if (meter !== null) result[key] = meter
  }
  return Object.keys(result).length === 0 ? null : result
}

/**
 * Create the monitor.
 * @param {object} deps dependencies.
 */
export function createUsageMonitor(deps) {
  const getSettings = deps.getSettings
  const getCredentials = deps.getCredentials
  const pool = deps.pool
  const fetchImpl = deps.fetchImpl ?? globalThis.fetch
  const log = deps.log ?? (() => {})
  const timeoutMs = deps.timeoutMs ?? DEFAULT_TIMEOUT_MS
  const lastProbe = new Map()
  const inFlight = new Map()

  async function probe(account, force = false) {
    if (account.protocol !== 'opencode-go') return null
    if (account.credentialMode !== 'managed' && account.credentialRef === '') return null
    const now = Date.now()
    const previous = lastProbe.get(account.id)
    if (!force && previous !== undefined && now - previous < STALE_MS) return null
    if (inFlight.has(account.id)) return inFlight.get(account.id)
    const url = usageUrlFor(account)
    if (url === undefined) {
      pool.applyUsage(account.id, {}, '无法从 Base URL 推导用量接口')
      return null
    }
    const job = (async () => {
      const credentials = getCredentials()
      try {
        let apiKey = ''
        if (account.credentialMode === 'managed') {
          if (credentials === undefined || typeof credentials.readRecord !== 'function') {
            pool.applyUsage(account.id, {}, '宿主没有凭据记录服务')
            return null
          }
          const record = await credentials.readRecord(`dsh-account-relay/${account.id}`)
          if (record === undefined || record === null || record.kind !== 'api-key' || typeof record.key !== 'string' || record.key === '') {
            pool.applyUsage(account.id, {}, '插件托管凭据未配置')
            return null
          }
          apiKey = record.key
        } else {
          const key = await credentials?.resolve(account.credentialRef)
          if (key === undefined || key.value === '') {
            pool.applyUsage(account.id, {}, `凭据引用「${account.credentialRef}」未配置`)
            return null
          }
          apiKey = key.value
        }
        const signal = typeof AbortSignal.timeout === 'function' ? AbortSignal.timeout(timeoutMs) : undefined
        const response = await fetchImpl(url, {
          method: 'GET',
          headers: { authorization: `Bearer ${apiKey}`, accept: 'application/json' },
          signal,
          redirect: 'error',
        })
        if (!response.ok) {
          pool.applyUsage(account.id, {}, `用量接口返回 HTTP ${response.status}`)
          return null
        }
        const payload = await response.json()
        const usage = normalizeUsage(payload)
        if (usage === null) {
          pool.applyUsage(account.id, {}, '用量接口返回了无法识别的字段')
          return null
        }
        lastProbe.set(account.id, Date.now())
        pool.applyUsage(account.id, usage)
        return usage
      } catch {
        pool.applyUsage(account.id, {}, '用量查询失败（凭据或网络错误）')
        return null
      } finally {
        inFlight.delete(account.id)
      }
    })()
    inFlight.set(account.id, job)
    return job
  }

  /** Refresh every OpenCode account, or one, and await the cached single-flight jobs. */
  async function refresh(accountId = undefined, options = {}) {
    const accounts = getSettings().accounts.filter(account =>
      account.protocol === 'opencode-go'
      && account.enabled
      && (accountId === undefined || account.id === accountId))
    const results = await Promise.all(accounts.map(account => probe(account, options.force === true)))
    return results.filter(result => result !== null)
  }

  /** Fire-and-forget background tick; never awaited by a chat request. */
  function tick() {
    void refresh(undefined, { force: false }).catch(error => {
      log(`用量轮询失败：${error instanceof Error ? error.message : String(error)}`)
    })
  }

  return { refresh, tick, normalizeUsage }
}
