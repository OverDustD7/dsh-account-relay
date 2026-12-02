/**
 * Account Relay Host plugin.
 *
 * Registers the `account-relay` LLM provider (display name 账号接力), its
 * virtual models, the arbiter and the settings API used by the native sidebar
 * panel. Settings keep credential references only; secret values live in the
 * DSH credentials service.
 */

import { createPool, createPoolState } from './lib/engine.js'
import { createAssistantActivity } from './lib/activity.js'
import { FailureHistory, RouteHistory } from './lib/failures.js'
import { createAdapter } from './lib/adapter.js'
import { createApiHandler } from './lib/server.js'
import { createUsageMonitor } from './lib/usage.js'
import { DISPLAY_NAME, PROVIDER_ID, SettingsStore } from './lib/settings.js'

export const name = 'dsh-account-relay'
export const inject = ['llm', 'webServer']

const POLL_INTERVAL_MS = 60000
const HOST_POOLS = Symbol.for('dsh-account-relay.host-pools.v1')

async function checkReachability(ctx, account, signal) {
  let endpoint = account.baseURL
  if (account.kind === 'native') {
    const provider = ctx.llm.listConfigurableProviders().find(row => row.provider === account.provider)
    if (provider === undefined) return 'unavailable'
    const settings = ctx.get('settings')?.describe({ redactSecrets: true })
      .find(row => row.ns === provider.settingsNs)
    const profile = provider.settingsPath.reduce((value, key) => value?.[key], settings?.value)
    endpoint = profile?.baseURL || provider.baseURLEnv?.map(name => process.env[name]).find(Boolean)
      || provider.defaultBaseURL
  }
  if (typeof endpoint !== 'string' || endpoint === '') return 'unavailable'
  const url = new URL(endpoint)
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return 'unavailable'
  url.username = ''
  url.password = ''
  url.search = ''
  url.hash = ''
  await fetch(url, {
    method: 'HEAD',
    redirect: 'manual',
    signal: AbortSignal.any([signal, AbortSignal.timeout(5000)]),
  })
  return 'reachable'
}

export function apply(ctx) {
  const store = new SettingsStore()
  const pools = globalThis[HOST_POOLS] ??= new Map()
  const previous = pools.get(store.file)
  const host = previous?.state === undefined ? { state: previous ?? createPoolState() } : previous
  pools.set(store.file, host)
  const failures = new FailureHistory()
  const routeHistory = new RouteHistory()
  const assistantActivity = host.assistantActivity ??= createAssistantActivity()
  const loaded = store.load()
  let settings = loaded.settings
  let warnings = loaded.errors.slice()

  const getSettings = () => settings
  const getCredentials = () => {
    try {
      return ctx.get('credentials')
    } catch {
      return undefined
    }
  }
  const getLlm = () => {
    try {
      return ctx.get('llm')
    } catch {
      return undefined
    }
  }
  const getSessions = () => {
    try {
      const service = ctx.get('sessions')
      return typeof service?.list === 'function' ? service.list() : []
    } catch {
      return []
    }
  }
  const getSessionTitle = () => {
    try {
      return ctx.get('sessionTitle')
    } catch {
      return undefined
    }
  }
  const getRunningSessions = () => {
    const agents = ctx.get('agents')?.list() ?? []
    return agents.flatMap(agent => {
      if (agent.status !== 'running') return []
      const selected = agent.model.current()
      return selected?.provider === PROVIDER_ID
        ? [{ sessionId: String(agent.id), relayModelId: selected.model, requestStage: assistantActivity.stage(agent) }]
        : []
    })
  }

  const services = { getSettings, getCredentials, getLlm }
  host.services = services
  const pool = createPool({
    state: host.state,
    getSettings,
    getRunningSessions,
    checkReachability: (account, signal) => checkReachability(ctx, account, signal),
    onEvent(event) {
      if (event.level !== 'info') {
        try {
          ctx.logger?.warn?.(`[account-relay] ${event.message}`)
        } catch {
          // Diagnostics are best-effort.
        }
      }
    },
  })
  ctx.on('agent/assistant-stream', ({ agent, frame }) => assistantActivity.accept(agent, frame), { global: true })
  ctx.on('agent/status', ({ agent, status }) => {
    // An idle agent can start another turn with the same object.
    if (status === 'idle') assistantActivity.clear(agent)
    queueMicrotask(() => pool.recheck())
  }, { global: true })

  const adapter = createAdapter({
    getSettings: () => host.services?.getSettings() ?? getSettings(),
    pool,
    getCredentials: () => host.services?.getCredentials(),
    getLlm: () => host.services?.getLlm(),
    recordFailure(row) {
      try {
        failures.append(row)
      } catch {
        ctx.logger?.warn?.('[account-relay] 无法保存本地请求记录')
      }
    },
    recordDispatch(row) {
      routeHistory.record(row)
    },
    log(message) {
      try {
        ctx.logger?.warn?.(`[account-relay] ${message}`)
      } catch {
        // Diagnostics are best-effort.
      }
    },
  })

  try {
    ctx.effect(() => ctx.llm.registerAdapter([PROVIDER_ID], adapter), 'account-relay: llm provider')
  } catch (error) {
    warnings.push(`注册模型提供商失败：${error instanceof Error ? error.message : String(error)}`)
  }

  const usage = createUsageMonitor({
    getSettings,
    getCredentials,
    pool,
    log(message) {
      try {
        ctx.logger?.warn?.(`[account-relay] ${message}`)
      } catch {
        // Diagnostics are best-effort.
      }
    },
  })

  const saveSettings = (next) => {
    const saved = store.save(next)
    settings = saved
    warnings = []
    try {
      ctx.emit('llm/models-updated', PROVIDER_ID)
    } catch {
      // The model directory also reloads on its own refresh.
    }
    usage.tick()
    try {
      pool.syncSettings()
    } catch (error) {
      warnings.push(`更新等待项失败：${error instanceof Error ? error.message : String(error)}`)
    }
    return saved
  }

  const handler = createApiHandler({
    getSettings,
    saveSettings,
    getPool: () => pool,
    getCredentials,
    getSessions,
    getSessionTitle,
    refreshUsage: (accountId, options) => usage.refresh(accountId, options),
    recover: accountId => pool.recover(accountId),
    skipRecoveryWait: accountId => pool.skipRecoveryWait(accountId),
    getWarnings: () => warnings,
    getFailureHistory: () => failures.list(),
    getRouteHistory: () => routeHistory.list(),
    getLlm,
  })

  try {
    ctx.effect(
      () => ctx.webServer.register({
        kind: 'prefix',
        path: '/account-relay',
        auth: 'required',
        handler,
      }),
      'account-relay: settings api',
    )
  } catch (error) {
    warnings.push(`注册设置接口失败：${error instanceof Error ? error.message : String(error)}`)
  }

  ctx.effect(() => {
    const timer = setInterval(() => usage.tick(), POLL_INTERVAL_MS)
    if (typeof timer?.unref === 'function') timer.unref()
    return () => clearInterval(timer)
  }, 'account-relay: usage poller')

  ctx.effect(() => () => {
    if (host.services === services) host.services = undefined
    pool.close({ handoff: true })
  }, 'account-relay: pool shutdown')

  // Prime the cache without blocking activation and without any paid inference.
  usage.tick()
}
