/**
 * Account Relay arbiter.
 *
 * Accounts share their concurrency across relay models. All groups are used in
 * order, and waiting work is reconsidered when any referenced account can run.
 * A fast group can be exchanged with a priority session at a request boundary.
 */

import { DEFAULT_BASE_REACHABILITY_INTERVAL_MS, DEFAULT_BASE_RETRY_ATTEMPTS, DEFAULT_BASE_RETRY_INTERVAL_MS, DEFAULT_SWITCH_BACK_MS } from './settings.js'

export const CAPACITY_DOMAIN = 'shared-account'
export const AFFINITY_TTL_MS = 30 * 60 * 1000
const MAX_AFFINITY_ENTRIES = 2000

export class PoolError extends Error {
  constructor(message, code, details = {}) {
    super(message)
    this.name = 'PoolError'
    this.code = code
    this.details = details
  }
}

function defaultNow() {
  return Date.now()
}

function defaultSchedule(callback, delay) {
  const handle = setTimeout(callback, Math.max(0, delay))
  if (typeof handle?.unref === 'function') handle.unref()
  return handle
}

function defaultCancel(handle) {
  clearTimeout(handle)
}

function sameLane(a, b) {
  return a !== null && b !== null && a !== undefined && b !== undefined
    && a.accountId === b.accountId && a.upstreamModel === b.upstreamModel
}

/** A lane without an explicit valid tier keeps its old positional priority. */
function laneTier(lane, index = 0) {
  return Number.isInteger(lane?.tier) && lane.tier >= 1 ? lane.tier : index + 1
}

function lanesFor(model, role) {
  return role === 'accelerator' ? (model.accelerators ?? []) : model.lanes
}

function tieredLanes(model, role) {
  return lanesFor(model, role).map((lane, index) => ({ lane, tier: laneTier(lane, index) }))
}

function tiersFor(model, role) {
  return [...new Set(tieredLanes(model, role).map(entry => entry.tier))].sort((a, b) => a - b)
}

function orderedGroups(model) {
  const groups = tiersFor(model, 'base').map(tier => ({ role: 'base', tier, order: tier }))
  const used = new Set(groups.map(group => group.order))
  let previous = 0
  for (const tier of tiersFor(model, 'accelerator')) {
    let order = Math.max(tier, previous + 1)
    while (used.has(order)) order += 1
    groups.push({ role: 'accelerator', tier, order })
    previous = order
  }
  return groups.sort((a, b) => a.order - b.order)
}

function groupKey(model, role, tier) {
  return `${model.id}\u0000${role}\u0000${tier}`
}

function saturationError(model, reasons) {
  const detail = reasons.length === 0 ? '没有可用线路' : reasons.join('；')
  return new PoolError(`虚拟模型「${model.label}」当前没有可用线路：${detail}`, 'SATURATED', {
    modelId: model.id,
    reasons,
  })
}

function abortError() {
  const error = new Error('请求已取消')
  error.name = 'AbortError'
  error.code = 'ABORTED'
  return error
}

/**
 * Create one arbiter.
 * @param {object} options pool options.
 * @param {() => object} options.getSettings current validated settings snapshot.
 * @param {() => number} [options.now] clock.
 * @param {(callback: () => void, delay: number) => unknown} [options.schedule] timer source.
 * @param {(handle: unknown) => void} [options.cancel] timer canceller.
 * @param {(event: object) => void} [options.onEvent] observer for recent status.
 * @param {() => Array<{sessionId: string, relayModelId: string}>} [options.getRunningSessions] Host turns still in progress.
 * @param {(account: object, signal: AbortSignal) => Promise<string>} [options.checkReachability] Non-inference endpoint check.
 * @param {ReturnType<typeof createPoolState>} [options.state] State retained across adapter reloads in one host.
 */
export function createPool(options) {
  const getSettings = options.getSettings
  const now = options.now ?? defaultNow
  const schedule = options.schedule ?? defaultSchedule
  const cancel = options.cancel ?? defaultCancel
  const onEvent = options.onEvent ?? (() => {})
  const getRunningSessions = options.getRunningSessions ?? (() => [])
  const state = options.state ?? createPoolState()
  state.waiters ??= new Set()
  state.exchanges ??= new Map()
  state.queueOutcomes ??= []
  const { runtime, affinity, activeLeases, activeSessions, completedRoutes, recent, lifecycle,
    waiters, exchanges, queueOutcomes } = state
  const groupCursor = new Map()
  const laneCursor = new Map()
  let closed = false
  let pumping = false
  let vacancyTimer = null

  function record(level, message, extra = {}) {
    const event = { at: now(), level, message, ...extra }
    recent.push(event)
    if (recent.length > 60) recent.shift()
    try {
      onEvent(event)
    } catch {
      // Observers must never break arbitration.
    }
    return event
  }

  function note(type, fields) {
    lifecycle.push({ at: now(), type, ...fields })
    if (lifecycle.length > 120) lifecycle.shift()
  }

  function runningSessions() {
    try {
      return getRunningSessions()
    } catch {
      return []
    }
  }

  function accountOf(accountId) {
    return getSettings().accounts.find(account => account.id === accountId)
  }

  function runtimeOf(accountId) {
    let entry = runtime.get(accountId)
    if (entry === undefined) {
      entry = {
        active: 0,
        vacancies: [],
        vacancySource: undefined,
        retryNeeded: false,
        retryActive: false,
        preserveVacancies: false,
        baseFailures: 0,
        skipBaseWaiting: false,
        reachabilityTimer: null,
        reachabilityController: null,
        reachabilitySettled: null,
        reachability: null,
        failureSequence: 0,
        cooldownUntil: 0,
        quota: { state: 'ok', recoversAt: null, probeActive: false, reason: '' },
        usage: null,
        lastError: null,
        lastSuccessAt: 0,
        pumpTimer: null,
      }
      runtime.set(accountId, entry)
    }
    return entry
  }

  function clearPump(entry) {
    if (entry.pumpTimer !== null) {
      cancel(entry.pumpTimer)
      entry.pumpTimer = null
    }
  }

  function schedulePump(accountId, at) {
    if (closed || state.current?.schedulePump !== schedulePump) {
      state.current?.schedulePump(accountId, at)
      return
    }
    const entry = runtimeOf(accountId)
    clearPump(entry)
    const delay = Math.min(2147483647, Math.max(0, at - now()))
    entry.pumpTimer = schedule(() => {
      entry.pumpTimer = null
      if (now() < at) schedulePump(accountId, at)
      else pump()
    }, delay)
  }

  function eligibility(account, entry) {
    if (account === undefined) return { ok: false, reason: 'disabled', message: '账号不存在' }
    if (!account.enabled) return { ok: false, reason: 'disabled', message: '账号已停用' }
    if (entry.quota.state === 'exhausted') {
      const recoversAt = entry.quota.recoversAt
      if (typeof recoversAt === 'number' && now() >= recoversAt) {
        entry.quota.state = 'probing'
        entry.quota.probeActive = false
        record('info', `账号「${account.label}」额度窗口已重置，下一次请求作为单条试探`, {
          accountId: account.id, code: 'QUOTA_PROBE',
        })
      } else {
        return { ok: false, reason: 'quota', message: '额度耗尽' }
      }
    }
    if (entry.quota.state === 'probing' && entry.quota.probeActive) {
      return { ok: false, reason: 'probe', message: '额度恢复试探进行中' }
    }
    if (entry.cooldownUntil > now()) {
      return { ok: false, reason: 'cooldown', message: `冷却中（${Math.ceil((entry.cooldownUntil - now()) / 1000)}s）` }
    }
    if (entry.retryActive) return { ok: false, reason: 'probe', message: '恢复试探进行中' }
    return { ok: true }
  }

  function laneAvailable(account, entry) {
    return eligibility(account, entry).ok
      && (account.concurrency === null || entry.active < account.concurrency)
  }

  function switchBackDuration() {
    return getSettings().switchBackMs ?? DEFAULT_SWITCH_BACK_MS
  }

  function baseRetryAttempts() {
    return getSettings().baseRetryAttempts ?? DEFAULT_BASE_RETRY_ATTEMPTS
  }

  function waitsForBase(entry) {
    return entry.baseFailures > 0 && entry.baseFailures <= baseRetryAttempts() && !entry.skipBaseWaiting
  }

  function checksInBackground(entry) {
    return entry.baseFailures > 0 && (entry.skipBaseWaiting || entry.baseFailures > baseRetryAttempts())
  }

  function stopReachability(entry) {
    if (entry.reachabilityTimer !== null) cancel(entry.reachabilityTimer)
    entry.reachabilityTimer = null
    entry.reachabilityController?.abort()
  }

  function scheduleReachability(accountId, entry, reschedule = false) {
    if (closed || state.current?.scheduleReachability !== scheduleReachability) {
      state.current?.scheduleReachability(accountId, entry, reschedule)
      return
    }
    if (typeof options.checkReachability !== 'function' || !checksInBackground(entry)
      || !accountOf(accountId)?.enabled) {
      stopReachability(entry)
      return
    }
    if (entry.reachabilityController !== null) return
    if (entry.reachabilityTimer !== null) {
      if (!reschedule) return
      cancel(entry.reachabilityTimer)
    }
    const interval = getSettings().baseReachabilityIntervalMs ?? DEFAULT_BASE_REACHABILITY_INTERVAL_MS
    entry.reachabilityTimer = schedule(async () => {
      entry.reachabilityTimer = null
      const account = accountOf(accountId)
      if (closed || !account?.enabled || !checksInBackground(entry)) return
      if (entry.active > 0 || currentVacancies(account, entry).some(slot => slot.releasedAt === null)
        || [...waiters].some(waiter =>
        (waiter.recoveryAccountId ?? waiter.accountId) === accountId)) {
        scheduleReachability(accountId, entry)
        return
      }
      const controller = new AbortController()
      entry.reachabilityController = controller
      entry.reachabilitySettled = Promise.resolve()
        .then(() => controller.signal.aborted ? undefined : options.checkReachability(account, controller.signal))
        .catch(() => 'unreachable')
        .then(state => {
          entry.reachabilityController = null
          entry.reachabilitySettled = null
          if (!controller.signal.aborted) entry.reachability = { state, checkedAt: now() }
          scheduleReachability(accountId, entry)
        })
    }, interval)
  }

  function skipRecoveryWait(accountId) {
    const account = accountOf(accountId)
    const entry = account === undefined ? undefined : runtimeOf(accountId)
    if (entry === undefined || !waitsForBase(entry)) return
    entry.skipBaseWaiting = true
    record('info', `账号「${account.label}」已停止排队，后台继续检查`, { accountId, code: 'BASE_RETRY_SKIPPED' })
    scheduleReachability(accountId, entry)
    pump()
  }

  function currentVacancies(account, entry) {
    const vacancies = entry.vacancies
    if (vacancies.length === 0) return vacancies
    if (!sameAccountIdentity(account, entry.vacancySource)) {
      vacancies.length = 0
      return vacancies
    }
    const cutoff = now() - switchBackDuration()
    for (let index = vacancies.length - 1; index >= 0; index -= 1) {
      const { lease, releasedAt } = vacancies[index]
      const model = getSettings().models.find(candidate => candidate.id === lease.modelId)
      if (!model?.enabled || ![...model.lanes, ...(model.accelerators ?? [])].some(lane => sameLane(lease, lane))) {
        vacancies.splice(index, 1)
        continue
      }
      if (releasedAt !== null && releasedAt <= cutoff) {
        note('protection_expired', requestRoute(lease))
        vacancies.splice(index, 1)
      }
    }
    const free = Math.max(0, (account.concurrency ?? Infinity) - entry.active)
    if (vacancies.length > free) vacancies.splice(0, vacancies.length - free)
    return vacancies
  }

  // A free slot can be unreserved (-1), assigned to a former occupant, or
  // unavailable to this request (null) while its reservation is in force.
  function vacancyIndex(account, entry, sessionId, swapOwner) {
    const vacancies = currentVacancies(account, entry)
    const own = vacancies.findIndex(slot => slot.sessionId === sessionId)
    if (own !== -1) return own
    const exchanged = vacancies.findIndex(slot => slot.sessionId === swapOwner)
    if (exchanged !== -1) return exchanged
    if (account.concurrency === null || account.concurrency - entry.active > vacancies.length) return -1
    return null
  }

  function clearVacancyTimer() {
    if (vacancyTimer !== null) cancel(vacancyTimer)
    vacancyTimer = null
  }

  function scheduleVacancyPump() {
    clearVacancyTimer()
    if (closed || waiters.size === 0) return
    let deadline = Infinity
    for (const [id, entry] of runtime) {
      for (const slot of currentVacancies(accountOf(id), entry)) {
        if (slot.releasedAt !== null) deadline = Math.min(deadline, slot.releasedAt + switchBackDuration())
      }
    }
    if (deadline !== Infinity) {
      vacancyTimer = schedule(() => {
        vacancyTimer = null
        pump()
      }, Math.max(0, deadline - now()))
    }
  }

  function groupLanes(model, role, tier) {
    return tieredLanes(model, role).filter(entry => entry.tier === tier).map(entry => entry.lane)
  }

  function tierOfLane(model, lane, role) {
    return tieredLanes(model, role).find(entry => sameLane(entry.lane, lane))?.tier
  }

  function policySignature(model, orderedPriority = false) {
    const priority = model.prioritySessions ?? []
    return JSON.stringify([model.lanes, model.accelerators ?? [], orderedPriority ? priority : priority.toSorted()])
  }

  function affinityKey(model, sessionId) {
    return `${model.id}\u0000${sessionId}`
  }

  function pruneAffinity() {
    for (const [key, entry] of affinity) {
      if (now() - entry.lastUsedAt > AFFINITY_TTL_MS) affinity.delete(key)
    }
    if (affinity.size > MAX_AFFINITY_ENTRIES) {
      const oldest = [...affinity.entries()].sort((a, b) => a[1].lastUsedAt - b[1].lastUsedAt)
      for (const [key] of oldest.slice(0, affinity.size - MAX_AFFINITY_ENTRIES)) affinity.delete(key)
    }
  }

  function findAffinityLane(model, entry) {
    if (entry.role === 'accelerator') {
      const lane = (model.accelerators ?? []).find(candidate => sameLane(candidate, entry))
      return lane === undefined ? null : { lane, role: 'accelerator' }
    }
    const lane = model.lanes.find(candidate => sameLane(candidate, entry))
    return lane === undefined ? null : { lane, role: 'base' }
  }

  function sameAccountIdentity(account, entry) {
    if (account === undefined || !account.enabled) return false
    const kind = entry.accountKind ?? entry.kind ?? 'manual'
    if ((account.kind ?? 'manual') !== kind) return false
    if (kind === 'native') return account.provider === entry.provider
    return account.credentialMode === entry.credentialMode
      && account.credentialRef === entry.credentialRef
      && account.baseURL === entry.baseURL
      && account.protocol === entry.protocol
  }

  /**
   * Validate one stored affinity entry against the current settings and health.
   * Returns undefined after invalidating an entry that can never be reused.
   */
  function affinityOf(model, sessionId) {
    if (sessionId === '') return undefined
    const key = affinityKey(model, sessionId)
    const entry = affinity.get(key)
    if (entry === undefined) return undefined
    if (now() - entry.lastUsedAt > AFFINITY_TTL_MS) {
      affinity.delete(key)
      return undefined
    }
    if (entry.policySignature !== policySignature(model)) {
      affinity.delete(key)
      return undefined
    }
    const located = findAffinityLane(model, entry)
    if (located === null) {
      affinity.delete(key)
      return undefined
    }
    const account = accountOf(entry.accountId)
    if (!sameAccountIdentity(account, entry)) {
      affinity.delete(key)
      return undefined
    }
    const gate = eligibility(account, runtimeOf(account.id))
    if (!gate.ok) {
      // Quota exhaustion, invalidation, cooldown and disablement all bypass
      // affinity immediately instead of waiting for the protection window.
      affinity.delete(key)
      return undefined
    }
    return { key, entry, ...located }
  }

  function rememberAffinity(model, lane, role, sessionId) {
    if (sessionId === '') return
    const key = affinityKey(model, sessionId)
    const account = accountOf(lane.accountId)
    if (account === undefined) return
    const tier = tierOfLane(model, lane, role)
    affinity.set(key, {
      modelId: model.id,
      accountId: lane.accountId,
      upstreamModel: lane.upstreamModel,
      role,
      tier,
      accountKind: account.kind ?? 'manual',
      provider: account.provider ?? '',
      credentialMode: account.credentialMode,
      credentialRef: account.credentialRef,
      baseURL: account.baseURL,
      protocol: account.protocol,
      policySignature: policySignature(model),
      lastUsedAt: now(),
    })
  }

  function noteAffinityEnd(model, lease) {
    if (lease.sessionId === '') return
    const key = affinityKey(model, lease.sessionId)
    const entry = affinity.get(key)
    if (entry === undefined) return
    if (entry.accountId !== lease.accountId || entry.upstreamModel !== lease.upstreamModel || entry.role !== lease.role) return
    entry.lastUsedAt = now()
  }

  function sessionLeases(modelId, sessionId) {
    return activeSessions.get(affinityKey({ id: modelId }, sessionId))
  }

  function requestRoute(lease) {
    return {
      id: lease.id,
      sessionId: lease.sessionId,
      relayModelId: lease.modelId,
      accountId: lease.accountId,
      accountLabel: lease.account.label,
      provider: lease.account.provider ?? '',
      upstreamModel: lease.upstreamModel,
    }
  }

  function makeLease(account, entry, lane, model, sessionId, priority, role, ownedVacancy) {
    const preferred = orderedGroups(model)[0]
    const tier = tierOfLane(model, lane, role)
    let releasedPriorSlot = false
    if (sessionId !== '') {
      for (const [otherId, other] of runtime) {
        if (otherId === account.id) continue
        for (let i = other.vacancies.length - 1; i >= 0; i -= 1) {
          const slot = other.vacancies[i]
          if (slot.sessionId !== sessionId || slot.lease.modelId !== model.id) continue
          other.vacancies.splice(i, 1)
          releasedPriorSlot = true
        }
      }
    }
    entry.active += 1
    const reachabilitySettled = entry.reachabilitySettled
    entry.reachabilityController?.abort()
    const retryProbe = entry.retryNeeded
    if (retryProbe) entry.retryActive = true
    const quotaProbe = entry.quota.state === 'probing'
    if (quotaProbe) entry.quota.probeActive = true
    rememberAffinity(model, lane, role, sessionId)
    const lease = {
      id: ++state.sequence,
      accountId: account.id,
      account,
      lane,
      modelId: model.id,
      upstreamModel: lane.upstreamModel,
      role,
      tier,
      overflow: preferred.role !== role || preferred.tier !== tier,
      sessionId,
      priority,
      startedAt: now(),
      quotaProbe,
      retryProbe,
      observedFailure: entry.failureSequence,
      reported: false,
      released: false,
      releasedPriorSlot,
      routeReason: retryProbe ? 'recovery' : role === 'base' ? 'base' : 'overflow',
      reachabilitySettled,
      ownedVacancy,
      release() {
        releaseLease(lease)
      },
    }
    activeLeases.add(lease)
    note('request_started', requestRoute(lease))
    if (sessionId !== '') {
      const key = affinityKey(model, sessionId)
      let leases = activeSessions.get(key)
      if (leases === undefined) {
        leases = new Set()
        activeSessions.set(key, leases)
      }
      leases.add(lease)
    }
    return lease
  }

  function tryTake(account, lane, model, sessionId, priority, role, swapOwner) {
    const entry = runtimeOf(account.id)
    const gate = eligibility(account, entry)
    if (!gate.ok) return { lease: null, gate }
    if (account.concurrency !== null && entry.active >= account.concurrency) {
      return { lease: null, gate: { ok: false, reason: 'capacity', message: `并发已满（${entry.active}/${account.concurrency}）` } }
    }
    const vacancy = vacancyIndex(account, entry, sessionId, swapOwner)
    if (vacancy === null) return { lease: null, gate: { ok: false, message: '空位正为原会话保留' } }
    const ownedVacancy = vacancy >= 0 && entry.vacancies[vacancy].sessionId === sessionId
    const exchanged = vacancy >= 0 && !ownedVacancy
    if (vacancy >= 0) entry.vacancies.splice(vacancy, 1)
    const lease = makeLease(account, entry, lane, model, sessionId, priority, role, ownedVacancy)
    if (exchanged) lease.routeReason = 'priority_swap'
    return { lease, gate: { ok: true } }
  }

  /**
   * One account is one choice even if several lanes in the same tier point at
   * it (for example two models under one DSH provider). That keeps a shared
   * concurrency domain from being counted twice during balancing.
   */
  function groupCandidates(model, role, tier, exclude, matches = () => true) {
    const byAccount = new Map()
    for (const lane of groupLanes(model, role, tier)) {
      if (exclude.has(lane.accountId)) continue
      const account = accountOf(lane.accountId)
      if (account === undefined || !matches(account, lane)) continue
      let candidate = byAccount.get(account.id)
      if (candidate === undefined) {
        candidate = { account, lanes: [] }
        byAccount.set(account.id, candidate)
      }
      candidate.lanes.push(lane)
    }
    return [...byAccount.values()]
  }

  function chooseLane(candidate, model, role, tier) {
    const key = `${groupKey(model, role, tier)}\u0000${candidate.account.id}`
    const cursor = laneCursor.get(key) ?? 0
    const lane = candidate.lanes[cursor % candidate.lanes.length]
    laneCursor.set(key, cursor + 1)
    return lane
  }

  /**
   * Try one tier. Ready accounts are filtered by health and capacity; the
   * least-busy account wins and ties rotate with a per-tier cursor.
   */
  function tryTakeGroup(model, role, tier, sessionId, priority, exclude, reasons, matches, swapOwner) {
    if (reasons !== undefined) {
      for (const lane of groupLanes(model, role, tier)) {
        if (!exclude.has(lane.accountId) && accountOf(lane.accountId) === undefined) {
          reasons.push(`线路账号 "${lane.accountId}" 不存在`)
        }
      }
    }
    const candidates = groupCandidates(model, role, tier, exclude, matches)
    const ready = []
    for (const candidate of candidates) {
      const gate = eligibility(candidate.account, runtimeOf(candidate.account.id))
      if (gate.ok) ready.push(candidate)
      else if (reasons !== undefined) reasons.push(`${candidate.account.label}：${gate.message}`)
    }
    if (ready.length === 0) return null
    const withCapacity = ready.flatMap(candidate => {
      const entry = runtimeOf(candidate.account.id)
      if (candidate.account.concurrency !== null && entry.active >= candidate.account.concurrency) {
        reasons?.push(`${candidate.account.label}：并发已满（${entry.active}/${candidate.account.concurrency}）`)
        return []
      }
      if (vacancyIndex(candidate.account, entry, sessionId, swapOwner) === null) {
        reasons?.push(`${candidate.account.label}：空位正为原会话保留`)
        return []
      }
      return [candidate]
    })
    if (withCapacity.length === 0) return null
    const recovering = withCapacity.filter(candidate => runtimeOf(candidate.account.id).retryNeeded)
    const available = recovering.length > 0 ? recovering : withCapacity
    const minActive = Math.min(...available.map(candidate => runtimeOf(candidate.account.id).active))
    const tied = available.filter(candidate => runtimeOf(candidate.account.id).active === minActive)
    const key = groupKey(model, role, tier)
    const cursor = groupCursor.get(key) ?? 0
    const chosen = tied[cursor % tied.length]
    groupCursor.set(key, cursor + 1)
    const lane = chooseLane(chosen, model, role, tier)
    const result = tryTake(chosen.account, lane, model, sessionId, priority, role, swapOwner)
    if (result.lease !== null) return result.lease
    if (reasons !== undefined) reasons.push(`${chosen.account.label}：${result.gate.message}`)
    return null
  }

  function releaseLease(lease) {
    if (lease.released) return
    lease.released = true
    activeLeases.delete(lease)
    note('request_ended', { ...requestRoute(lease), outcome: lease.outcomeKind ?? 'released' })
    const entry = runtimeOf(lease.accountId)
    entry.active -= 1
    const account = accountOf(lease.accountId)
    const vacancies = currentVacancies(account, entry)
    const latestAccount = affinity.get(affinityKey({ id: lease.modelId }, lease.sessionId))?.accountId
    if (lease.sessionId !== '' && (lease.succeeded || lease.preserveOwnedVacancy)
      && (latestAccount === undefined || latestAccount === lease.accountId)
      && sameAccountIdentity(account, lease.account)) {
      const sibling = [...activeLeases].find(other => other.accountId === lease.accountId && other.sessionId === lease.sessionId)
      const running = runningSessions().some(row => row.sessionId === lease.sessionId && row.relayModelId === lease.modelId)
      if (sibling !== undefined) {
        sibling.ownedVacancy = true
      } else if ((account.concurrency ?? Infinity) > entry.active + vacancies.length
        && !vacancies.some(slot => slot.sessionId === lease.sessionId)
        && (running || switchBackDuration() > 0)) {
        entry.vacancySource = account
        vacancies.push({ sessionId: lease.sessionId, releasedAt: running ? null : now(), lease })
        if (!running) note('protection_started', { ...requestRoute(lease), until: now() + switchBackDuration() })
      }
    }
    if (lease.quotaProbe && !lease.reported) entry.quota.probeActive = false
    if (lease.retryProbe && !lease.reported) entry.retryActive = false
    const leases = sessionLeases(lease.modelId, lease.sessionId)
    leases?.delete(lease)
    const key = affinityKey({ id: lease.modelId }, lease.sessionId)
    if (leases?.size === 0) activeSessions.delete(key)
    if (lease.signal?.aborted) cancelExchange(exchanges.get(key))
    const model = getSettings().models.find(candidate => candidate.id === lease.modelId)
    if (model !== undefined) noteAffinityEnd(model, lease)
    state.current?.recheck()
  }

  function priorityRank(model, sessionId) {
    const index = (model.prioritySessions ?? []).indexOf(sessionId)
    return index === -1 ? Infinity : index
  }

  function cancelExchange(exchange) {
    if (exchange === undefined) return
    exchange.cancelled = true
    if (exchanges.get(exchange.priorityKey) === exchange) exchanges.delete(exchange.priorityKey)
  }

  function validExchange(model, exchange) {
    return !exchange.cancelled && now() - exchange.createdAt <= AFFINITY_TTL_MS
      && exchange.signature === policySignature(model, true)
  }

  function fastCandidatesForSession(model, group, sessionId, request) {
    const pending = sessionId === request?.sessionId ? request : [...waiters].find(row =>
      row.modelId === model.id && row.sessionId === sessionId)
    return groupCandidates(model, group.role, group.tier, pending?.exclude ?? new Set(), pending?.allowsRoute)
  }

  function exchangeHasHealthyFastRoute(model, groups, exchange) {
    return groups.filter(group => group.role === 'accelerator').some(group =>
      fastCandidatesForSession(model, group, exchange.prioritySessionId)
        .some(({ account }) => eligibility(account, runtimeOf(account.id)).ok))
  }

  function beginExchange(model, groups, fastGroup, request, rank, running) {
    for (const prioritySessionId of (model.prioritySessions ?? []).slice(0, rank)) {
      const priorityKey = affinityKey(model, prioritySessionId)
      if (exchanges.has(priorityKey)) continue
      if (!fastCandidatesForSession(model, fastGroup, prioritySessionId)
        .some(({ account }) => laneAvailable(account, runtimeOf(account.id)))) continue
      const leases = [...(sessionLeases(model.id, prioritySessionId) ?? [])]
      if (running.some(row => row.relayModelId === model.id && row.sessionId === prioritySessionId)) {
        for (const [id, entry] of runtime) {
          for (const vacancy of currentVacancies(accountOf(id), entry)) {
            if (vacancy.sessionId === prioritySessionId && vacancy.lease.modelId === model.id) leases.push(vacancy.lease)
          }
        }
      }
      for (const lease of leases) {
        if (lease.role !== 'base' || request.exclude.has(lease.accountId) || !request.allowsRoute(lease.account, lease.lane)) continue
        const slowGroup = groups.find(group => group.role === 'base' && group.tier === lease.tier)
        if (slowGroup === undefined || slowGroup.order >= fastGroup.order) continue
        if (!eligibility(accountOf(lease.accountId), runtimeOf(lease.accountId)).ok) continue
        const exchange = {
          priorityKey,
          prioritySessionId,
          sourceLease: lease,
          modelId: model.id,
          slowOrder: slowGroup.order,
          fastTier: fastGroup.tier,
          signature: policySignature(model, true),
          createdAt: now(),
          cancelled: false,
        }
        exchanges.set(priorityKey, exchange)
        request.exchange = exchange
        return true
      }
    }
    return false
  }

  function fastAllocation(model, groups, target, request, rank, running) {
    const active = [...activeLeases].filter(lease => lease.modelId === model.id)
    const usingFast = active.filter(lease => lease.role === 'accelerator')
    const claims = [...exchanges.values()].filter(exchange => exchange.modelId === model.id
      && validExchange(model, exchange) && priorityRank(model, exchange.prioritySessionId) < rank)
    const base = new Map()
    for (const group of groups) {
      if (group.role !== 'base' || group.order >= target.order) continue
      for (const { account } of groupCandidates(model, group.role, group.tier, new Set(), request.allowsRoute)) {
        if (!account.enabled) continue
        const entry = runtimeOf(account.id)
        const countsTowardBudget = eligibility(account, entry).ok || waitsForBase(entry)
        base.set(account.id, countsTowardBudget ? account.concurrency ?? Infinity : 0)
      }
    }
    if (base.size === 0) return { room: true, priorityOverflow: false, demand: new Set(), assignedPriority: [], base }
    for (const lease of activeLeases) {
      if (lease.modelId !== model.id && base.has(lease.accountId)) {
        base.set(lease.accountId, Math.max(0, base.get(lease.accountId) - 1))
      }
    }
    // A protected vacancy belongs to its existing session. It is not another
    // unit of demand alongside that same session's host activity or requests.
    const demand = new Set()
    for (const row of running) if (row.relayModelId === model.id) demand.add(row.sessionId)
    for (const row of [...active, ...waiters, request]) {
      if (row.modelId === model.id) demand.add(row.sessionId || row)
    }
    let baseCapacity = 0
    for (const [id, capacity] of base) {
      const reserved = currentVacancies(accountOf(id), runtimeOf(id)).filter(slot =>
        slot.lease.modelId !== model.id || !demand.has(slot.sessionId))
      baseCapacity += Math.max(0, capacity - reserved.length)
    }
    // A temporarily failing source keeps its slots in the budget while the
    // queue is waiting to recover it. Exhausted or bypassed queues use the
    // capacity that can actually accept requests.
    const canUseBase = [...base.keys()].some(id => !request.exclude.has(id)
      && eligibility(accountOf(id), runtimeOf(id)).ok)
    const overflow = demand.size - baseCapacity
    const budget = Math.max(canUseBase ? 0 : 1, overflow)
    const reserved = new Set()
    const alreadyFast = new Set(usingFast.map(lease => lease.sessionId))
    const assignedPriority = [...demand].filter(id => typeof id === 'string' && priorityRank(model, id) !== Infinity
      && fastCandidatesForSession(model, target, id, request).some(({ account }) => account.enabled))
      .sort((a, b) => priorityRank(model, a) - priorityRank(model, b))
      .slice(0, Math.max(0, overflow))
    // A running priority session can be between model requests. Its share of
    // the overflow still belongs to it, including while its request is on base.
    for (const id of assignedPriority) {
      if (id !== request.sessionId && !alreadyFast.has(id)) reserved.add(id)
    }
    for (const exchange of claims) {
      if (!alreadyFast.has(exchange.prioritySessionId)) reserved.add(exchange.prioritySessionId)
    }
    return {
      room: usingFast.length + reserved.size < budget,
      priorityOverflow: assignedPriority.includes(request.sessionId),
      demand,
      assignedPriority,
      base,
    }
  }

  function queueAccount(model, groups, exclude, allowsRoute) {
    for (const group of groups) {
      for (const { account } of groupCandidates(model, group.role, group.tier, exclude, allowsRoute)) {
        const entry = runtimeOf(account.id)
        const gate = eligibility(account, entry)
        if (gate.ok || gate.reason === 'probe' || gate.reason === 'cooldown'
          || gate.reason === 'quota' && Number.isFinite(entry.quota.recoversAt)) return account.id
      }
    }
    return undefined
  }

  function availableGroup(model, group, exclude, sessionId, accepts) {
    return groupCandidates(model, group.role, group.tier, exclude, accepts).some(({ account }) => {
      const entry = runtimeOf(account.id)
      return laneAvailable(account, entry) && vacancyIndex(account, entry, sessionId) !== null
    })
  }

  function unusedRoute(account, lane) {
    const matches = lease => lease.accountId === account.id && lease.upstreamModel === lane.upstreamModel
    return ![...activeLeases].some(matches)
      && !currentVacancies(account, runtimeOf(account.id)).some(slot => matches(slot.lease))
  }

  function hasRecoverySeat(account, entry, request) {
    if (account.concurrency === null) return true
    const vacancies = currentVacancies(account, entry)
    const holders = new Set(vacancies.map(slot => slot.sessionId))
    for (const lease of activeLeases) {
      if (lease.accountId === account.id && lease.sessionId !== '') holders.add(lease.sessionId)
    }
    if (holders.has(request.sessionId)) return true

    const claimed = new Set()
    for (const waiter of waiters) {
      if (waiter === request || waiter.recoveryAccountId !== account.id || holders.has(waiter.sessionId)) continue
      claimed.add(waiter.sessionId || waiter)
    }
    return claimed.has(request.sessionId || request)
      || entry.active + vacancies.length + claimed.size < account.concurrency
  }

  function recoveringBaseBefore(model, groups, target, request) {
    for (const group of groups) {
      if (group.role !== 'base' || group.order >= target.order) continue
      for (const { account } of groupCandidates(model, group.role, group.tier, request.exclude, request.allowsRoute)) {
        const entry = runtimeOf(account.id)
        if (!account.enabled || !waitsForBase(entry)
          || entry.cooldownUntil <= now() && !entry.retryActive) continue
        if (hasRecoverySeat(account, entry, request)) return account.id
      }
    }
    return undefined
  }

  function dispatch(request) {
    const model = getSettings().models.find(candidate => candidate.id === request.modelId)
    if (!model?.enabled) {
      const code = request.parked ? 'CONFIG_WITHDRAWN' : model === undefined ? 'UNKNOWN_MODEL' : 'MODEL_DISABLED'
      throw new PoolError('接力模型不可用', code, { modelId: request.modelId })
    }
    if (request.routeRefresh !== undefined) return null
    const { exclude, sessionId, allowsRoute } = request
    request.waitingForFastCapacity = false
    request.recoveryAccountId = undefined
    const rank = priorityRank(model, sessionId)
    const priority = rank === Infinity ? 'normal' : 'critical'
    const sessionRequests = [...(sessionLeases(model.id, sessionId) ?? [])]
    const runningOnBase = sessionRequests.some(lease => lease.role === 'base')
    const runningOnFast = sessionRequests.some(lease => lease.role === 'accelerator')
    const groups = orderedGroups(model)
    const running = runningSessions()
    const reasons = []
    let preferredWaitFastGroup
    const take = (group, matches, swapOwner) =>
      tryTakeGroup(model, group.role, group.tier, sessionId, priority, exclude, reasons,
        (account, lane) => allowsRoute(account, lane) && (matches === undefined || matches(account, lane)), swapOwner)
    const available = (group, matches) => availableGroup(model, group, exclude, sessionId,
      (account, lane) => allowsRoute(account, lane) && (matches === undefined || matches(account, lane)))
    const yieldsFastGroup = group => group.role === 'accelerator' && [...waiters].some(other => {
      if (other.modelId !== model.id || priorityRank(model, other.sessionId) >= rank) return false
      const incoming = exchanges.get(affinityKey(model, other.sessionId))
      if (incoming !== undefined && validExchange(model, incoming)) {
        if ((sessionLeases(model.id, other.sessionId)?.size ?? 0) > 0) return false
      } else if (other.recoveryAccountId !== undefined || other.exchange !== undefined && validExchange(model, other.exchange)) {
        return false
      }
      return availableGroup(model, group, other.exclude, other.sessionId, other.allowsRoute)
    })
    const exchangeForFasterSession = group =>
      group.role === 'accelerator' && beginExchange(model, groups, group, request, rank, running)
    const fastRoom = (group, isSwap = false, keepFast = false) => {
      if (group.role !== 'accelerator') return true
      const recovering = isSwap ? undefined : recoveringBaseBefore(model, groups, group, request)
      const allocation = fastAllocation(model, groups, group, request, rank, running)
      const priorityFast = recovering !== undefined && allocation.priorityOverflow
        && queueAccount(model, [group], exclude, allowsRoute) !== undefined
      if (recovering !== undefined && !priorityFast && !runningOnFast && !(keepFast && allocation.room)) {
        request.recoveryAccountId = recovering
        return false
      }
      const finishingBase = allocation.priorityOverflow && runningOnBase
      if (priorityFast || runningOnFast || finishingBase) preferredWaitFastGroup ??= group
      if (allocation.room && !finishingBase) return true
      request.waitingForFastCapacity = true
      return false
    }

    const fastGroupCapacity = fastGroup => {
      let total = 0
      for (const { account } of groupCandidates(model, fastGroup.role, fastGroup.tier, exclude, allowsRoute)) {
        if (!eligibility(account, runtimeOf(account.id)).ok) continue
        if (account.concurrency === null) return Infinity
        const otherActive = [...activeLeases].filter(lease => lease.modelId !== model.id && lease.accountId === account.id).length
        total += Math.max(0, account.concurrency - otherActive)
      }
      return total
    }
    const shouldDeferBaseToFast = (baseGroup, matches) => {
      if (baseGroup.role !== 'base' || rank === Infinity || runningOnBase) return false
      if (!available(baseGroup, matches)) return false
      for (const fastGroup of groups) {
        if (fastGroup.role !== 'accelerator' || fastGroup.order <= baseGroup.order) continue
        if (yieldsFastGroup(fastGroup) || !available(fastGroup)) continue
        const allocation = fastAllocation(model, groups, fastGroup, request, rank, running)
        if (!allocation.priorityOverflow || !allocation.room) continue
        const assignedIndex = allocation.assignedPriority.indexOf(sessionId)
        if (assignedIndex === -1 || assignedIndex >= fastGroupCapacity(fastGroup)) continue
        const baseHolders = new Set()
        for (const lease of activeLeases) {
          if (lease.modelId === model.id && lease.role === 'base' && allocation.base.has(lease.accountId)) {
            baseHolders.add(lease.sessionId || lease)
          }
        }
        for (const id of allocation.base.keys()) {
          for (const slot of currentVacancies(accountOf(id), runtimeOf(id))) {
            if (slot.lease.modelId === model.id && slot.lease.role === 'base') baseHolders.add(slot.sessionId)
          }
        }
        const assignedSet = new Set(allocation.assignedPriority)
        const hasLowerBaseNeed = [...allocation.demand].some(otherId => {
          if (otherId === sessionId || baseHolders.has(otherId)) return false
          if (typeof otherId === 'string' && assignedSet.has(otherId)) return false
          const otherWaiters = [...waiters].filter(waiter =>
            waiter.modelId === model.id && (waiter.sessionId || waiter) === otherId)
          return otherWaiters.length === 0 || otherWaiters.some(waiter =>
            availableGroup(model, baseGroup, waiter.exclude, waiter.sessionId, waiter.allowsRoute))
        })
        if (hasLowerBaseNeed) return true
      }
      return false
    }

    const ownExchange = exchanges.get(affinityKey(model, sessionId))
    if (ownExchange !== undefined) {
      if (validExchange(model, ownExchange)) {
        const fastGroups = groups.filter(group => group.role === 'accelerator')
        fastGroups.sort((a, b) => Number(b.tier === ownExchange.fastTier) - Number(a.tier === ownExchange.fastTier))
        if ((sessionLeases(model.id, sessionId)?.size ?? 0) === 0) {
          for (const group of fastGroups) {
            if (yieldsFastGroup(group) || !fastRoom(group, true)) continue
            const lease = take(group)
            if (lease !== null) {
              lease.routeReason = 'priority_swap'
              exchanges.delete(ownExchange.priorityKey)
              return lease
            }
          }
        }
        request.accountId = queueAccount(model, fastGroups, exclude, allowsRoute)
        if (request.accountId !== undefined) return null
      }
      cancelExchange(ownExchange)
    }

    const exchange = request.exchange
    if (exchange !== undefined && validExchange(model, exchange) && exchangeHasHealthyFastRoute(model, groups, exchange)) {
      const slowGroups = groups.filter(group => group.role === 'base' && group.order <= exchange.slowOrder)
      for (const group of slowGroups) {
        const lease = take(group, undefined, exchange.prioritySessionId)
        if (lease !== null) {
          // A different slot opened while the priority request was still
          // running. There is no longer an overflow to exchange for this one.
          if (!exchange.sourceLease.released) cancelExchange(exchange)
          else lease.routeReason = 'priority_swap'
          return lease
        }
      }
      request.accountId = queueAccount(model, slowGroups, exclude, allowsRoute)
      if (request.accountId !== undefined) return null
    }
    if (exchange !== undefined) cancelExchange(exchange)
    request.exchange = undefined

    let keepCurrentFast = false
    const affinityEntry = affinityOf(model, sessionId)
    if (affinityEntry !== undefined && !exclude.has(affinityEntry.entry.accountId)) {
      const current = groups.find(group => group.role === affinityEntry.role && group.tier === affinityEntry.entry.tier)
      if (current !== undefined) {
        const account = accountOf(affinityEntry.entry.accountId)
        const entry = runtimeOf(affinityEntry.entry.accountId)
        const keepFast = current.role === 'accelerator' && allowsRoute(account, affinityEntry.lane)
          && laneAvailable(account, entry) && vacancyIndex(account, entry, sessionId) !== null
        const returningWithinProtection = currentVacancies(account, entry).some(slot => slot.sessionId === sessionId
          && (slot.releasedAt !== null || slot.resumedWithinProtection))
        keepCurrentFast = keepFast
        const older = groups.filter(group => group.order < current.order)
        for (const group of older) {
          const returnable = (source, lane) => (!keepFast || group.role !== 'base' || !runtimeOf(source.id).retryNeeded)
            && (!returningWithinProtection || unusedRoute(source, lane))
          if (!available(group, returnable)) continue
          if (shouldDeferBaseToFast(group, returnable)) continue
          if (exchangeForFasterSession(group)) return dispatch(request)
          if (yieldsFastGroup(group)) continue
          if (!fastRoom(group)) continue
          const lease = take(group, returnable)
          if (lease !== null) {
            if (keepFast && group.role === 'base') lease.routeReason = 'base_available'
            return lease
          }
        }

        // One normal request in the current tier can test a recovered peer,
        // even if cached sessions would otherwise reuse their previous lane.
        const recoveringPeer = account => runtimeOf(account.id).retryNeeded
        if (!returningWithinProtection && !yieldsFastGroup(current) && available(current, recoveringPeer)
          && !shouldDeferBaseToFast(current, recoveringPeer)) {
          if (exchangeForFasterSession(current)) return dispatch(request)
          const lease = fastRoom(current, false, keepFast) ? take(current, recoveringPeer) : null
          if (lease !== null) return lease
        }
        if (!yieldsFastGroup(current) && account !== undefined && allowsRoute(account, affinityEntry.lane)
          && laneAvailable(account, entry) && !shouldDeferBaseToFast(current)) {
          if (vacancyIndex(account, entry, sessionId) !== null) {
            if (exchangeForFasterSession(current)) return dispatch(request)
            if (fastRoom(current, false, keepFast)) return tryTake(account, affinityEntry.lane, model, sessionId, priority, current.role).lease
          }
        }
      }
    }

    for (const group of groups) {
      const returnable = keepCurrentFast && group.role === 'base' ? source => !runtimeOf(source.id).retryNeeded : undefined
      if (shouldDeferBaseToFast(group, returnable)) continue
      if (exchangeForFasterSession(group)) return dispatch(request)
      if (yieldsFastGroup(group)) continue
      if (!fastRoom(group, false, keepCurrentFast)) continue
      const lease = take(group, returnable)
      if (lease !== null) return lease
    }
    if (preferredWaitFastGroup !== undefined) {
      request.recoveryAccountId = undefined
      request.waitingForFastCapacity = true
      request.accountId = queueAccount(model, [preferredWaitFastGroup], exclude, allowsRoute)
      return null
    }
    if (keepCurrentFast) {
      for (const group of groups) {
        if (group.role !== 'base') continue
        const lease = take(group, account => {
          const entry = runtimeOf(account.id)
          return entry.retryNeeded && !waitsForBase(entry)
        })
        if (lease !== null) return lease
      }
    }
    if (!runningOnFast) request.recoveryAccountId ??= recoveringBaseBefore(model, groups, { order: Infinity }, request)
    else request.waitingForFastCapacity = true
    // Older adapters handed off a fixed capability filter. A replacement
    // engine cannot rebuild it without the original request's input options.
    // End this unsent attempt explicitly if that filter is what keeps an
    // otherwise ready alternate out of the queue.
    if (request.reloadStage === 'resumed' && request.refreshRoutes === undefined
      && request.recoveryAccountId === undefined && !request.waitingForFastCapacity
      && groups.some(group => !available(group) && availableGroup(model, group, exclude, sessionId))) {
      throw new PoolError(
        '重载前排队的请求无法重新检查备用线路。本次尝试未发送，请在原会话继续。',
        'QUEUE_ROUTE_REBUILD_REQUIRED',
      )
    }
    const queuedAccount = request.recoveryAccountId ?? queueAccount(model, groups, exclude, allowsRoute)
    if (queuedAccount !== undefined) {
      // Full recovery queues stay unassigned unless another route can hold
      // the request. They do not claim a fourth slot on a three-slot source.
      request.accountId = request.recoveryAccountId
        ?? (waitsForBase(runtimeOf(queuedAccount)) ? undefined : queuedAccount)
      return null
    }
    throw saturationError(model, reasons)
  }

  function queueRow(request) {
    return { id: request.id, relayModelId: request.modelId, sessionId: request.sessionId, submission: 'not_sent' }
  }

  function recordQueueOutcome(row, outcome) {
    queueOutcomes.push({ ...row, outcome, at: now() })
    if (queueOutcomes.length > 20) queueOutcomes.shift()
  }

  function detachWaiter(request, outcome) {
    if (!waiters.delete(request)) return false
    const row = { ...queueRow(request), outcome }
    note('queue_ended', row)
    if (outcome !== 'admitted') recordQueueOutcome(row, outcome)
    request.signal?.removeEventListener('abort', request.onAbort)
    return true
  }

  function pump() {
    if (closed || pumping || state.current?.pump !== pump) return
    if (waiters.size === 0) {
      clearVacancyTimer()
      return
    }
    pumping = true
    try {
      const prioritised = request => {
        if (exchanges.has(affinityKey({ id: request.modelId }, request.sessionId))) return 2
        const retryEntry = runtime.get(request.retryAccountId)
        return Number(retryEntry !== undefined && waitsForBase(retryEntry))
      }
      let waitingBefore
      do {
        waitingBefore = waiters.size
        const requests = [...waiters].sort((a, b) => prioritised(b) - prioritised(a))
        for (const request of requests) request.recoveryAccountId = undefined
        for (const request of requests) {
          if (!waiters.has(request)) continue
          try {
            const lease = dispatch(request)
            if (lease === null) continue
            detachWaiter(request, 'admitted')
            lease.queuedAttempt = queueRow(request)
            lease.signal = request.signal
            request.resolve(lease)
          } catch (error) {
            detachWaiter(request, 'rejected')
            cancelExchange(request.exchange)
            request.reject(error)
          }
        }
      } while (waiters.size > 0 && waiters.size < waitingBefore)
    } finally {
      pumping = false
      scheduleVacancyPump()
    }
  }

  async function acquire(input) {
    if (closed || state.current?.acquire !== acquire) {
      if (typeof state.current?.acquire === 'function') return state.current.acquire(input)
      throw new PoolError('账号接力已关闭，本次尝试未发送', 'POOL_CLOSED')
    }
    if (input.signal?.aborted) throw abortError()
    pruneAffinity()
    for (const exchange of exchanges.values()) {
      if (now() - exchange.createdAt > AFFINITY_TTL_MS) cancelExchange(exchange)
    }
    pump()

    const request = {
      modelId: input.modelId,
      sessionId: typeof input.sessionId === 'string' ? input.sessionId : '',
      retryAccountId: input.retryAccountId,
      exclude: new Set(input.exclude ?? []),
      allowsRoute: input.allowsRoute ?? (() => true),
      refreshRoutes: input.refreshRoutes,
      signal: input.signal,
    }
    const lease = dispatch(request)
    if (lease !== null) {
      lease.signal = request.signal
      if (lease.releasedPriorSlot) pump()
      return lease
    }
    return new Promise((resolve, reject) => {
      request.id = ++state.sequence
      request.resolve = resolve
      request.reject = reject
      request.parked = true
      request.onAbort = () => {
        if (!detachWaiter(request, 'cancelled')) return
        cancelExchange(request.exchange)
        cancelExchange(exchanges.get(affinityKey({ id: request.modelId }, request.sessionId)))
        reject(abortError())
        state.current?.pump()
      }
      waiters.add(request)
      note('request_queued', {
        ...queueRow(request),
        recoveryAccountId: request.recoveryAccountId, swapSessionId: request.exchange?.prioritySessionId,
        waitingForFastCapacity: request.waitingForFastCapacity,
      })
      if (request.signal?.aborted) request.onAbort()
      else {
        request.signal?.addEventListener('abort', request.onAbort, { once: true })
        scheduleVacancyPump()
      }
    })
  }

  function earliestReset(usage) {
    if (usage === null || typeof usage !== 'object') return null
    const values = ['rolling', 'weekly', 'monthly']
      .map(key => usage[key]?.resetsAt)
      .filter(value => typeof value === 'string')
      .map(value => Date.parse(value))
      .filter(value => Number.isFinite(value) && value > now())
    return values.length === 0 ? null : Math.min(...values)
  }

  function report(lease, outcome = {}) {
    if (lease.reported) return
    lease.reported = true
    lease.outcomeKind = outcome.kind
    const entry = runtimeOf(lease.accountId)
    const account = accountOf(lease.accountId)
    const label = account?.label ?? lease.accountId
    if (lease.quotaProbe) entry.quota.probeActive = false
    if (lease.retryProbe) entry.retryActive = false
    if (outcome.kind === 'cancel') {
      lease.preserveOwnedVacancy = lease.ownedVacancy
      if (lease.queuedAttempt && outcome.submission === 'not_sent') {
        recordQueueOutcome(lease.queuedAttempt, 'cancelled')
      }
      return
    }

    if (outcome.kind === 'success') {
      lease.succeeded = true
      if (lease.sessionId !== '') {
        const key = affinityKey({ id: lease.modelId }, lease.sessionId)
        completedRoutes.delete(key)
        completedRoutes.set(key, { ...requestRoute(lease), finishedAt: now() })
        if (completedRoutes.size > 12) completedRoutes.delete(completedRoutes.keys().next().value)
      }
      if (lease.observedFailure !== entry.failureSequence) return
      entry.cooldownUntil = 0
      entry.lastSuccessAt = now()
      entry.lastError = null
      if (lease.retryProbe || lease.quotaProbe) {
        entry.retryNeeded = false
        entry.baseFailures = 0
        entry.skipBaseWaiting = false
        entry.preserveVacancies = false
        entry.reachability = null
        stopReachability(entry)
        entry.quota = { state: 'ok', recoversAt: null, probeActive: false, reason: '' }
        record('info', `账号「${label}」恢复并重新参与选路`, { accountId: lease.accountId, code: 'ACCOUNT_RECOVERED' })
      }
      return
    }

    lease.failureCapacity = {
      active: entry.active,
      limit: account?.concurrency ?? null,
      protected: account?.concurrency === null ? 0 : currentVacancies(account, entry).length,
      recoveryTrial: lease.retryProbe,
    }
    if (outcome.kind === 'request') {
      lease.preserveOwnedVacancy = lease.ownedVacancy
      record('warn', outcome.message ?? '上游拒绝了这次请求', {
        accountId: lease.accountId, code: outcome.code ?? 'INVALID_REQUEST', modelId: lease.modelId,
      })
      return false
    }
    const transportRetrying = Number.isFinite(outcome.transportRetryDelayMs) && outcome.transportRetryDelayMs > 0
    const transient = outcome.kind === 'rate-limit' || outcome.kind === 'server' || outcome.kind === 'transport'
    const transientBase = !transportRetrying && lease.role === 'base' && transient
    lease.preserveOwnedVacancy = (transient || transportRetrying) && lease.ownedVacancy
    const previousFailures = entry.baseFailures
    if (!transportRetrying) {
      if (!transientBase) {
        entry.baseFailures = 0
        entry.skipBaseWaiting = false
        entry.reachability = null
      } else if (previousFailures === 0 || lease.retryProbe) {
        entry.baseFailures += 1
      }
    }
    const retryAttempts = baseRetryAttempts()
    entry.failureSequence = ++state.sequence
    entry.preserveVacancies = transient
    if (!entry.preserveVacancies) entry.vacancies.length = 0
    if (!transportRetrying) entry.retryNeeded = true
    if (outcome.kind === 'quota') {
      entry.quota.state = 'exhausted'
      entry.quota.reason = outcome.message ?? '上游返回额度/预算拒绝'
      entry.quota.recoversAt = outcome.recoversAt ?? earliestReset(entry.usage) ?? now() + 60000
      entry.lastError = entry.quota.reason
      schedulePump(lease.accountId, entry.quota.recoversAt)
    } else {
      const fallbackDelay = outcome.kind === 'auth' ? 60000 : outcome.kind === 'rate-limit' ? 20000 : 5000
      const suggestedDelay = Number.isFinite(outcome.retryAfterMs) && outcome.retryAfterMs > 0
        ? Math.max(1000, outcome.retryAfterMs)
        : transientBase && retryAttempts > 0 ? 0 : fallbackDelay
      const delay = transportRetrying
        ? Math.max(1000, outcome.transportRetryDelayMs)
        : transientBase && retryAttempts > 0
          ? Math.max(suggestedDelay, getSettings().baseRetryIntervalMs ?? DEFAULT_BASE_RETRY_INTERVAL_MS)
          : suggestedDelay
      entry.cooldownUntil = now() + delay
      entry.lastError = outcome.message ?? '上游请求失败'
      schedulePump(lease.accountId, entry.cooldownUntil)
    }
    record('warn', outcome.kind === 'transport' ? entry.lastError : `账号「${label}」请求失败：${entry.lastError}`, {
      accountId: lease.accountId, code: outcome.code ?? 'ERROR', modelId: lease.modelId,
      status: outcome.status, capacity: lease.failureCapacity,
    })
    if (transientBase && retryAttempts > 0 && previousFailures <= retryAttempts && entry.baseFailures > retryAttempts) {
      record('info', `账号「${label}」已用完排队重试次数，后续按线路顺位分配`, {
        accountId: lease.accountId, code: 'BASE_RETRY_EXHAUSTED', modelId: lease.modelId,
      })
    }
    scheduleReachability(lease.accountId, entry)
    return transientBase && waitsForBase(entry)
  }

  function applyUsage(accountId, usage, error = undefined) {
    const entry = runtimeOf(accountId)
    if (error !== undefined) {
      entry.usage = { ...(entry.usage ?? {}), error: String(error), checkedAt: now() }
      record('warn', `账号用量查询失败：${String(error)}`, { accountId, code: 'USAGE_ERROR' })
      return
    }
    entry.usage = { ...usage, checkedAt: now(), error: null }
    if (entry.quota.state === 'exhausted') {
      const reset = earliestReset(usage)
      if (reset !== null) {
        entry.quota.recoversAt = reset
        schedulePump(accountId, reset)
      }
    }
  }

  function recover(accountId) {
    const account = accountOf(accountId)
    if (account === undefined) throw new PoolError(`账号 "${accountId}" 不存在`, 'ACCOUNT_REMOVED', { accountId })
    const entry = runtimeOf(accountId)
    entry.quota.state = 'probing'
    entry.quota.recoversAt = null
    entry.quota.probeActive = false
    entry.cooldownUntil = 0
    entry.vacancies.length = 0
    entry.baseFailures = 0
    entry.skipBaseWaiting = false
    entry.reachability = null
    stopReachability(entry)
    entry.quota.reason = ''
    entry.retryNeeded = true
    clearPump(entry)
    record('info', `账号「${account.label}」已手动恢复，下一条请求作为单条试探`, { accountId, code: 'MANUAL_RECOVER' })
    pump()
  }

  function refreshQueuedRoutes(settings) {
    const jobs = []
    for (const request of waiters) {
      if (request.refreshRoutes === undefined || !settings.models.some(model => model.id === request.modelId && model.enabled)) continue
      const refresh = request.refreshRoutes(settings)
      request.routeRefresh = refresh
      jobs.push({ request, refresh })
    }
    if (jobs.length === 0) return
    // Reconsider the queue together so a quicker metadata lookup cannot
    // change which request gets the first available slot.
    void Promise.allSettled(jobs.map(job => job.refresh)).then(results => {
      for (const [index, { request, refresh }] of jobs.entries()) {
        if (request.routeRefresh !== refresh || !waiters.has(request)) continue
        request.routeRefresh = undefined
        const result = results[index]
        if (result.status === 'fulfilled' || !detachWaiter(request, 'rejected')) continue
        cancelExchange(request.exchange)
        cancelExchange(exchanges.get(affinityKey({ id: request.modelId }, request.sessionId)))
        request.reject(result.reason)
      }
      state.current?.pump()
    })
  }

  function syncSettings() {
    const settings = getSettings()
    groupCursor.clear()
    laneCursor.clear()
    for (const [key, entry] of affinity) {
      const model = settings.models.find(candidate => candidate.id === entry.modelId)
      if (!model?.enabled || !sameAccountIdentity(accountOf(entry.accountId), entry)
        || entry.policySignature !== policySignature(model)) affinity.delete(key)
    }
    for (const exchange of exchanges.values()) {
      const model = settings.models.find(candidate => candidate.id === exchange.modelId)
      if (!model?.enabled || !validExchange(model, exchange)) cancelExchange(exchange)
    }
    for (const [accountId, entry] of runtime) scheduleReachability(accountId, entry, true)
    refreshQueuedRoutes(settings)
    recheck()
  }

  function recheck() {
    if (closed || state.current?.recheck !== recheck) return
    const running = new Map(runningSessions().map(row => [affinityKey({ id: row.relayModelId }, row.sessionId), row]))
    for (const [key, row] of state.lastRunning) if (!running.has(key)) note('relay_turn_ended', row)
    state.lastRunning = running
    const stoppedAt = now()
    if (options.getRunningSessions !== undefined) {
      for (const exchange of exchanges.values()) {
        if (exchange.sourceLease.released && !running.has(exchange.priorityKey)
          && (sessionLeases(exchange.modelId, exchange.prioritySessionId)?.size ?? 0) === 0) {
          cancelExchange(exchange)
        }
      }
    }
    for (const [accountId, entry] of runtime) {
      for (const slot of currentVacancies(accountOf(accountId), entry)) {
        if (running.has(affinityKey({ id: slot.lease.modelId }, slot.sessionId))) {
          if (slot.releasedAt !== null) slot.resumedWithinProtection = true
          slot.releasedAt = null
        } else if (slot.releasedAt === null) {
          slot.releasedAt = stoppedAt
          slot.resumedWithinProtection = false
          note('protection_started', { ...requestRoute(slot.lease), until: stoppedAt + switchBackDuration() })
        }
      }
    }
    pump()
  }

  function accountState(account, entry) {
    if (!account.enabled) return 'disabled'
    if (entry.quota.state === 'exhausted') return 'quota-exhausted'
    if (entry.quota.state === 'probing' || entry.retryActive) return 'probing'
    if (entry.cooldownUntil > now()) return 'cooldown'
    return 'ok'
  }

  function status() {
    const settings = getSettings()
    const queueSizes = new Map()
    for (const request of waiters) {
      const accountId = request.recoveryAccountId ?? request.accountId
      if (accountId !== undefined && (request.exchange === undefined || request.exchange.cancelled)) {
        queueSizes.set(accountId, (queueSizes.get(accountId) ?? 0) + 1)
      }
    }
    const accounts = settings.accounts.map((account) => {
      const entry = runtimeOf(account.id)
      return {
        id: account.id,
        label: account.label,
        enabled: account.enabled,
        kind: account.kind ?? 'manual',
        provider: account.provider ?? '',
        protocol: account.protocol,
        credentialMode: account.credentialMode,
        credentialRef: account.credentialRef,
        concurrency: account.concurrency,
        active: entry.active,
        reserved: account.concurrency === null ? 0 : currentVacancies(account, entry).length,
        queued: queueSizes.get(account.id) ?? 0,
        state: accountState(account, entry),
        cooldownRemainingMs: Math.max(0, entry.cooldownUntil - now()),
        quota: {
          state: entry.quota.state,
          reason: entry.quota.reason,
          recoversAt: entry.quota.recoversAt,
          probeActive: entry.quota.probeActive,
          usage: entry.usage,
        },
        lastError: entry.lastError,
        baseRetryExhausted: entry.baseFailures > 0 && entry.baseFailures > baseRetryAttempts(),
        baseRetryWaiting: waitsForBase(entry),
        baseRetrySkipped: entry.skipBaseWaiting,
        reachability: entry.reachability,
        lastSuccessAt: entry.lastSuccessAt,
      }
    })
    const queues = Array.from(queueSizes, ([accountId, count]) => ({ accountId, count }))
    const protections = new Map()
    for (const account of settings.accounts) {
      const entry = runtimeOf(account.id)
      if (entry.retryNeeded && !entry.preserveVacancies) continue
      for (const slot of currentVacancies(account, entry)) {
        if (slot.releasedAt === null) continue
        const key = affinityKey({ id: slot.lease.modelId }, slot.sessionId)
        const protectedUntil = slot.releasedAt + switchBackDuration()
        if (protectedUntil > (protections.get(key)?.protectedUntil ?? 0)) {
          protections.set(key, { protectedUntil, account })
        }
      }
    }
    return {
      generatedAt: now(),
      capacityDomain: CAPACITY_DOMAIN,
      switchBackMs: settings.switchBackMs,
      accounts,
      totals: { active: activeLeases.size, queued: waiters.size, affinity: affinity.size },
      activeRequests: Array.from(activeLeases, requestRoute),
      waitingRequests: Array.from(waiters, request => ({
        ...queueRow(request),
        ...(request.accountId === undefined ? {} : { waitingSourceLabel: accountOf(request.accountId)?.label }),
        ...(request.reloadStage === undefined ? {} : { reloadStage: request.reloadStage }),
        ...(request.exchange !== undefined && !request.exchange.cancelled
          ? { swapSessionId: request.exchange.prioritySessionId } : {}),
        ...(request.waitingForFastCapacity ? { waitingForFastCapacity: true } : {}),
        ...(request.recoveryAccountId === undefined ? {} : {
          waitingForBaseRecovery: true,
          recoverySourceLabel: accountOf(request.recoveryAccountId)?.label,
        }),
      })),
      completedRequests: Array.from(completedRoutes, ([key, row]) => {
        const protection = protections.get(key)
        if (protection === undefined) return row
        return {
          ...row,
          protectedUntil: protection.protectedUntil,
          ...(protection.account.id === row.accountId ? {} : { protectionSourceLabel: protection.account.label }),
        }
      }).reverse(),
      queues,
      runningSessions: runningSessions(),
      lifecycle: lifecycle.slice(),
      queueOutcomes: queueOutcomes.slice().reverse(),
      recent: recent.slice(-30),
      closed,
    }
  }

  function rejectWaiting(outcome, message) {
    for (const request of waiters) {
      if (detachWaiter(request, outcome)) request.reject(new PoolError(message, 'POOL_CLOSED'))
    }
    exchanges.clear()
  }

  function close({ handoff = false } = {}) {
    if (closed) return
    closed = true
    clearVacancyTimer()
    if (state.current?.recheck !== recheck) return
    state.current = undefined
    for (const entry of runtime.values()) {
      clearPump(entry)
      stopReachability(entry)
    }
    if (!handoff) {
      rejectWaiting('closed', '账号接力已关闭，排队中的尝试未发送')
      return
    }
    if (waiters.size === 0) return
    for (const request of waiters) {
      request.reloadStage = 'awaiting_reload'
      note('queue_handoff_wait', queueRow(request))
    }
    const timer = schedule(() => {
      state.cancelQueueHandoff = undefined
      if (state.current === undefined) rejectWaiting('reload_timeout', '账号接力重载未完成，排队中的尝试未发送')
    }, 5000)
    state.cancelQueueHandoff = () => cancel(timer)
  }

  state.cancelQueueHandoff?.()
  state.cancelQueueHandoff = undefined
  state.current = { acquire, pump, recheck, schedulePump, scheduleReachability }
  for (const request of waiters) {
    request.reloadStage = 'resumed'
    note('queue_handoff_resumed', queueRow(request))
  }
  for (const [id, entry] of runtime) {
    const deadline = entry.quota.state === 'exhausted' ? entry.quota.recoversAt : entry.cooldownUntil
    if (deadline > now()) schedulePump(id, deadline)
    scheduleReachability(id, entry)
  }
  refreshQueuedRoutes(getSettings())
  recheck()

  return { acquire, report, applyUsage, recover, skipRecoveryWait, syncSettings, status, close, recent, recheck }
}

/** Request identities and protected routes belong to the DSH host, not an adapter load. */
export function createPoolState() {
  return {
    runtime: new Map(), affinity: new Map(), activeLeases: new Set(), activeSessions: new Map(),
    completedRoutes: new Map(), waiters: new Set(), exchanges: new Map(),
    recent: [], lifecycle: [], queueOutcomes: [], lastRunning: new Map(), sequence: 0,
  }
}
