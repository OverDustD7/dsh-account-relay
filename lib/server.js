/**
 * Host HTTP API for the Account Relay settings panel.
 *
 * Same-origin only (the page fetches these routes with its authenticated
 * cookie), JSON in and out, and secret values can be written but never read
 * back. Every response is `no-store`.
 */

import { PROVIDER_ID, DISPLAY_NAME, publicSettings, validateSettings } from './settings.js'

const MAX_BODY_BYTES = 256 * 1024

function sendJson(res, status, value) {
  const body = JSON.stringify(value)
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'cache-control': 'no-store',
    'content-length': Buffer.byteLength(body),
  })
  res.end(body)
}

async function readJson(req) {
  const chunks = []
  let total = 0
  for await (const chunk of req) {
    total += chunk.length
    if (total > MAX_BODY_BYTES) {
      const error = new Error('请求体过大')
      error.status = 413
      throw error
    }
    chunks.push(chunk)
  }
  if (chunks.length === 0) return {}
  const text = Buffer.concat(chunks).toString('utf8')
  try {
    const value = JSON.parse(text)
    if (typeof value !== 'object' || value === null || Array.isArray(value)) {
      const error = new Error('请求体必须是 JSON 对象')
      error.status = 400
      throw error
    }
    return value
  } catch (cause) {
    if (cause.status !== undefined) throw cause
    const error = new Error('请求体不是有效 JSON')
    error.status = 400
    throw error
  }
}

function compactId(id) {
  const text = String(id)
  return text.length > 18 ? `${text.slice(0, 8)}…${text.slice(-6)}` : text
}

/**
 * Build the route handler.
 * @param {object} deps dependencies supplied by index.js.
 */
export function createApiHandler(deps) {
  const getSettings = deps.getSettings
  const saveSettings = deps.saveSettings
  const getPool = deps.getPool
  const getCredentials = deps.getCredentials
  const getSessions = deps.getSessions
  const getSessionTitle = deps.getSessionTitle
  const refreshUsage = deps.refreshUsage
  const recover = deps.recover
  const skipRecoveryWait = deps.skipRecoveryWait
  const getWarnings = deps.getWarnings
  const getFailureHistory = deps.getFailureHistory ?? (() => [])
  const getRouteHistory = deps.getRouteHistory ?? (() => [])
  const getLlm = deps.getLlm ?? (() => undefined)

  async function credentialInfo(settings) {
    const credentials = getCredentials()
    const result = {}
    for (const account of settings.accounts) {
      if ((account.kind ?? 'manual') === 'native') {
        result[account.id] = {
          mode: 'native',
          provider: account.provider,
          configured: true,
          writable: false,
          managedBy: 'DSH 模型与凭据服务',
        }
        continue
      }
      if (account.credentialMode === 'managed') {
        const key = `dsh-account-relay/${account.id}`
        if (credentials === undefined || typeof credentials.describeRecord !== 'function') {
          result[account.id] = { mode: 'managed', key, configured: false, writable: false, error: '宿主没有凭据记录服务' }
          continue
        }
        try {
          const info = await credentials.describeRecord(key)
          result[account.id] = {
            mode: 'managed',
            key,
            configured: info.configured === true,
            writable: info.writable === true,
          }
        } catch {
          result[account.id] = { mode: 'managed', key, configured: false, writable: false, error: '凭据服务无法读取该记录' }
        }
        continue
      }
      const ref = account.credentialRef
      if (ref === '') {
        result[account.id] = { mode: 'external', ref: '', configured: true, writable: false, source: '无凭据（匿名请求）' }
        continue
      }
      if (credentials === undefined) {
        result[account.id] = { mode: 'external', ref, configured: false, writable: false, error: '宿主没有凭据服务' }
        continue
      }
      try {
        const info = await credentials.describe(ref)
        result[account.id] = {
          mode: 'external',
          ref,
          configured: info.configured === true,
          writable: false,
          managedBy: 'DSH 或来源插件',
          ...typeof info.source === 'string' ? { source: info.source } : {},
        }
      } catch {
        result[account.id] = {
          mode: 'external',
          ref,
          configured: false,
          writable: false,
          managedBy: 'DSH 或来源插件',
          error: '凭据服务无法读取该引用',
        }
      }
    }
    return result
  }

  function sessionsView(settings) {
    const priorityBySession = new Map()
    for (const model of settings.models) {
      for (const sessionId of model.prioritySessions ?? []) {
        const models = priorityBySession.get(sessionId) ?? []
        models.push(model.id)
        priorityBySession.set(sessionId, models)
      }
    }
    const priority = new Set(priorityBySession.keys())
    const titleService = getSessionTitle()
    const rows = []
    const seen = new Set()
    const sessions = typeof getSessions === 'function' ? getSessions() : []
    for (const session of sessions) {
      if (session?.header?.origin === 'subagent') continue
      const id = String(session.id)
      if (seen.has(id)) continue
      seen.add(id)
      let title = ''
      try {
        title = titleService?.get(session)?.title ?? ''
      } catch {
        title = ''
      }
      rows.push({
        id,
        title: title === '' ? compactId(id) : title,
        cwd: typeof session.header?.cwd === 'string' ? session.header.cwd : '',
        createdAt: session.header?.createdAt ?? 0,
        live: true,
        priority: priority.has(id),
        priorityModels: priorityBySession.get(id) ?? [],
      })
    }
    for (const [id, models] of priorityBySession) {
      if (seen.has(id)) continue
      rows.push({ id, title: compactId(id), cwd: '', createdAt: 0, live: false, priority: true, priorityModels: models })
    }
    rows.sort((a, b) => b.createdAt - a.createdAt)
    return rows.slice(0, 50)
  }

  async function state() {
    const settings = getSettings()
    return {
      ok: true,
      provider: { id: PROVIDER_ID, name: DISPLAY_NAME },
      settings: publicSettings(settings),
      status: getPool().status(),
      credentials: await credentialInfo(settings),
      sessions: sessionsView(settings),
      warnings: getWarnings(),
      failureHistory: getFailureHistory(),
      routeHistory: getRouteHistory(),
      notes: {
        capacity: '所有虚拟模型共享同一账号并发额度（共享配额域：账号）',
        verification: '本插件不做额外的凭据验证调用，也不发起探测性付费推理；真实用量只在真实推理发生时产生。',
        priority: '每个接力模型独立维护 prioritySessions；同一 DSH sessionId 在不同模型上可分别判定。',
        affinity: '运行中的会话继续持有常用线路名额。保护期从会话当轮结束起算，默认 5 分钟，0 表示关闭。',
        credentials: '面板只能写入 dsh-account-relay 命名空间下的托管凭据；外部引用（如 PROVIDER_API_KEY）只读。',
      },
    }
  }

  function assertSameOrigin(req) {
    const origin = req.headers.origin
    if (typeof origin !== 'string' || origin === '') return
    const host = req.headers.host
    try {
      if (new URL(origin).host !== host) {
        const error = new Error('跨站请求被拒绝')
        error.status = 403
        throw error
      }
    } catch (cause) {
      if (cause.status !== undefined) throw cause
      const error = new Error('Origin 无效')
      error.status = 403
      throw error
    }
  }

  return async function handler(req, res) {
    try {
      if (req.method !== 'GET' && req.method !== 'POST') {
        sendJson(res, 405, { ok: false, error: '只支持 GET / POST' })
        return
      }
      const url = new URL(req.url ?? '/', 'http://localhost')
      const route = url.pathname.replace(/^\/account-relay\/api\/?/u, '')
      if (req.method === 'POST') assertSameOrigin(req)

      if (req.method === 'GET' && (route === '' || route === 'state')) {
        sendJson(res, 200, await state())
        return
      }

      if (req.method === 'GET' && route === 'ping') {
        sendJson(res, 200, { ok: true, name: DISPLAY_NAME })
        return
      }

      if (req.method === 'GET' && route === 'catalog') {
        const llm = getLlm()
        if (llm === undefined || typeof llm.listProviders !== 'function') {
          sendJson(res, 503, { ok: false, error: '宿主没有可用的模型目录服务' })
          return
        }
        const providers = []
        const errors = []
        let listed
        try {
          listed = await llm.listProviders()
        } catch {
          sendJson(res, 502, { ok: false, error: '读取 DSH 提供商目录失败' })
          return
        }
        for (const provider of listed) {
          if (provider.id === PROVIDER_ID) continue
          let models = []
          try {
            models = await llm.listModels(provider.id)
          } catch (error) {
            errors.push({ provider: provider.id, error: '模型目录读取失败' })
            continue
          }
          if (models.length === 0) continue
          providers.push({
            id: provider.id,
            name: provider.name,
            models: models.map(model => ({
              id: model.id,
              name: model.name,
              ...typeof model.description === 'string' ? { description: model.description } : {},
              ...Array.isArray(model.inputModalities) ? { inputModalities: model.inputModalities.filter(value => typeof value === 'string') } : {},
            })),
          })
        }
        providers.sort((a, b) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id))
        sendJson(res, 200, { ok: true, providers, errors })
        return
      }

      if (req.method === 'GET' && route === 'reasoning') {
        const provider = url.searchParams.get('provider')
        const model = url.searchParams.get('model')
        if (!provider || !model || provider === PROVIDER_ID) {
          sendJson(res, 400, { ok: false, error: '请选择一个 DSH 来源模型' })
          return
        }
        try {
          const info = await getLlm()?.resolveModelInfo?.(provider, model)
          const efforts = (info?.reasoning?.efforts ?? []).map(({ id, name }) => ({ id, name }))
          sendJson(res, 200, { ok: true, efforts })
        } catch {
          sendJson(res, 404, { ok: false, error: '暂时无法读取此模型的推理档位' })
        }
        return
      }

      if (req.method === 'GET' && route === 'diagnostics') {
        const llm = getLlm()
        let registered = false
        let providerName = ''
        let models = []
        let error = ''
        try {
          const providers = await llm?.listProviders?.() ?? []
          const provider = providers.find(entry => entry.id === PROVIDER_ID)
          registered = provider !== undefined
          providerName = provider?.name ?? ''
          if (registered) models = await llm.listModels(PROVIDER_ID)
        } catch (failure) {
          error = failure instanceof Error ? failure.message : String(failure)
        }
        const resolvedModels = await Promise.all(models.map(async model => {
          let resolved
          let imageMeter = false
          try {
            resolved = await llm?.resolveModelInfo?.(PROVIDER_ID, model.id)
          } catch {
            // A missing source must not prevent reporting the other models.
          }
          try {
            llm.imageRequestPricing(PROVIDER_ID, model.id)
            const target = llm.imageRequestTarget(PROVIDER_ID, model.id, { width: 1, height: 1, bytes: 68 })
            imageMeter = target.width === 1 && target.height === 1 && target.imageTargetBytes === 68
          } catch {
            // Check the registered adapter, including after a live reload.
          }
          return {
            id: model.id,
            name: model.name,
            contextWindow: resolved?.context?.contextWindow ?? null,
            defaultMaxTokens: resolved?.defaultMaxTokens ?? null,
            badge: model.badge ?? null,
            imageMeter,
          }
        }))
        sendJson(res, 200, {
          ok: true,
          provider: { id: PROVIDER_ID, name: DISPLAY_NAME, registered, providerName },
          models: resolvedModels,
          settingsAccounts: getSettings().accounts.length,
          settingsModels: getSettings().models.length,
          error,
        })
        return
      }

      if (req.method === 'POST' && route === 'settings') {
        const body = await readJson(req)
        const result = validateSettings(body.settings ?? body)
        if (!result.ok) {
          sendJson(res, 400, { ok: false, error: '设置校验失败', errors: result.errors })
          return
        }
        try {
          saveSettings(result.settings)
        } catch (error) {
          sendJson(res, 400, {
            ok: false,
            error: error instanceof Error ? error.message : String(error),
            errors: error?.errors ?? [],
          })
          return
        }
        sendJson(res, 200, await state())
        return
      }

      if (req.method === 'POST' && route === 'secret') {
        const body = await readJson(req)
        const accountId = typeof body.accountId === 'string' ? body.accountId.trim() : ''
        const value = typeof body.value === 'string' ? body.value : ''
        const account = getSettings().accounts.find(candidate => candidate.id === accountId)
        if (account === undefined) {
          sendJson(res, 404, { ok: false, error: '账号不存在' })
          return
        }
        if ((account.kind ?? 'manual') === 'native') {
          sendJson(res, 400, { ok: false, error: '原生 DSH 来源的凭据由 DSH 管理，面板不会读写它' })
          return
        }
        if (account.credentialMode !== 'managed') {
          sendJson(res, 400, { ok: false, error: '该账号使用外部凭据引用，由 DSH 或来源插件管理，面板不能覆盖' })
          return
        }
        if (value === '') {
          sendJson(res, 400, { ok: false, error: '秘密值不能为空；要移除请用删除' })
          return
        }
        const credentials = getCredentials()
        if (credentials === undefined || typeof credentials.modifyRecord !== 'function') {
          sendJson(res, 503, { ok: false, error: '宿主没有凭据记录服务' })
          return
        }
        try {
          await credentials.modifyRecord(`dsh-account-relay/${account.id}`, async () => ({ kind: 'api-key', key: value }))
        } catch {
          sendJson(res, 500, { ok: false, error: '凭据服务拒绝了写入' })
          return
        }
        sendJson(res, 200, { ok: true })
        return
      }

      if (req.method === 'POST' && route === 'secret/delete') {
        const body = await readJson(req)
        const accountId = typeof body.accountId === 'string' ? body.accountId.trim() : ''
        const account = getSettings().accounts.find(candidate => candidate.id === accountId)
        if (account === undefined) {
          sendJson(res, 404, { ok: false, error: '账号不存在' })
          return
        }
        if ((account.kind ?? 'manual') === 'native') {
          sendJson(res, 400, { ok: false, error: '原生 DSH 来源的凭据由 DSH 管理，面板不会读写它' })
          return
        }
        if (account.credentialMode !== 'managed') {
          sendJson(res, 400, { ok: false, error: '外部凭据引用由 DSH 或来源插件管理' })
          return
        }
        const credentials = getCredentials()
        if (credentials === undefined || typeof credentials.deleteRecord !== 'function') {
          sendJson(res, 503, { ok: false, error: '宿主没有凭据记录服务' })
          return
        }
        try {
          await credentials.deleteRecord(`dsh-account-relay/${account.id}`)
        } catch {
          sendJson(res, 500, { ok: false, error: '凭据服务拒绝了删除' })
          return
        }
        sendJson(res, 200, { ok: true })
        return
      }

      if (req.method === 'POST' && (route === 'recover' || route === 'recovery/skip-wait')) {
        const body = await readJson(req)
        const accountId = typeof body.accountId === 'string' ? body.accountId : ''
        try {
          if (route === 'recover') recover(accountId)
          else skipRecoveryWait(accountId)
        } catch (error) {
          sendJson(res, 400, { ok: false, error: error instanceof Error ? error.message : String(error) })
          return
        }
        sendJson(res, 200, await state())
        return
      }

      if (req.method === 'POST' && route === 'usage/refresh') {
        const body = await readJson(req)
        const accountId = typeof body.accountId === 'string' && body.accountId !== '' ? body.accountId : undefined
        await refreshUsage(accountId, { force: true })
        sendJson(res, 200, await state())
        return
      }

      sendJson(res, 404, { ok: false, error: '未知的账号接力接口' })
    } catch (error) {
      sendJson(res, error?.status ?? 500, { ok: false, error: error instanceof Error ? error.message : String(error) })
    }
  }
}
