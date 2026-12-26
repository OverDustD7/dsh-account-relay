// Account Relay · Web client half.
//
// The panel is intentionally a short path: create a relay model, pick an
// existing DSH provider/model, then order the routes. Manual endpoints and
// credentials remain available under Advanced.

window.__ModuleLoader__.load({
  id: 'dsh-account-relay',
  factory(require) {
    const React = require('react')
    const h = React.createElement
    const { useCallback, useEffect, useRef, useState, useSyncExternalStore } = React

    const PANEL_ID = 'account-relay'
    const PANEL_ORDER = 25

    const DICT = {
      zh: {
        'panel.title': '账号接力',
        'panel.subtitle': '沿用 DSH 已配置的模型，按优先组顺序接力。',
        'editor.models': '接力模型',
        'editor.routes': '线路优先组',
        'tier.number': '优先组',
        'tier.add': '新增优先组',
        'tier.addPeer': '添加同组模型',
        'tier.move': '移动到优先组',
        'tier.new': '新的优先组',
        'editor.acceleration': '快组',
        'tier.accelerator': '快组',
        'tier.chooseAccelerators': '从上面的优先组标记快组。普通会话按组顺序接力，必要时与优先会话换位。',
        'tier.duplicate': '目标线路里已有相同的模型。先移除重复的模型，再调整分组。',
        'editor.manage': '管理接力模型',
        'editor.sources': '高级来源设置',
        'editor.sessionCount': '已标记',
        'editor.matchAll': '全部来源',
        'editor.manualPick': '使用手工来源',
        'editor.modelId': '上游模型 ID',
        'editor.addSelected': '加入线路',
        'editor.noRoute': '选一个 DSH 现有模型作为首选线路。随后可以继续添加候补。',
        'editor.orderHint': '从上往下找能接单的组。同组优先分给当前请求较少的账号。',
        'editor.awaiting': '排队',
        'editor.requests': '请求中',
        'editor.protectOff': '已关闭',
        'common.loading': '正在读取…',
        'common.retry': '重试',
        'common.save': '保存',
        'common.saving': '保存中…',
        'common.saved': '已保存',
        'common.cancel': '取消',
        'common.delete': '删除',
        'common.advanced': '高级',
        'common.enabled': '启用',
        'common.none': '未配置',
        'common.refresh': '刷新',
        'empty.title': '还没有接力模型',
        'empty.hint': '创建一个接力模型，然后选择 DSH 里现有的提供商和模型。',
        'empty.action': '创建接力模型',
        'empty.lines': '这个接力模型还没有线路。选择 DSH 现有模型开始。',
        'model.add': '新增接力模型',
        'model.name': '名称',
        'model.delete.confirm': '删除这个接力模型？',
        'model.routes': '线路（按顺序尝试）',
        'model.route.add': '选择 DSH 模型',
        'model.noSource': '来源不可用',
        'route.concurrency': '并发',
        'route.shared': '同一提供商的所有线路共用这个并发',
        'source.title': '选择 DSH 提供商与模型',
        'source.hint': '沿用这些模型在 DSH 中的设置与凭据。',
        'source.search': '搜索模型',
        'source.empty': 'DSH 模型目录为空。',
        'source.loading': '正在读取 DSH 模型目录…',
        'source.error': '读取 DSH 模型目录失败',
        'source.retry': '重新读取',
        'source.provider': '提供商',
        'source.noModel': '没有匹配的模型',
        'account.section': '来源与并发',
        'account.hint': '同一提供商下的多个模型共用一个并发上限；不同提供商分别计数。',
        'account.empty': '选择模型后，这里会显示来源与共享并发。',
        'account.native': 'DSH 提供商',
        'account.manual': '手工来源',
        'account.addManual': '添加手工来源',
        'account.label': '名称',
        'account.baseURL': 'Base URL',
        'account.protocol': '协议',
        'account.credentialMode': '凭据来源',
        'account.managed': '插件托管',
        'account.external': '外部引用',
        'account.credentialRef': '凭据引用',
        'account.setSecret': '设置托管凭据',
        'account.clearSecret': '删除托管凭据',
        'account.secretConfigured': '凭据已配置',
        'account.secretMissing': '凭据未配置',
        'account.delete.confirm': '删除这个手工来源？引用它的线路会失效。',
        'account.orphan': '已被删除或停用',
        'concurrency.title': '调整并发上限',
        'concurrency.hint': '同一提供商下所有接力线路共享这个并发。',
        'concurrency.value': '并发上限',
        'concurrency.unlimited': '不限并发',
        'concurrency.upstreamLimit': '上游自己的并发限制仍然生效。',
        'reasoning.title': '推理档位映射',
        'reasoning.hint': '在 DSH 会话里选择接力档位。每条线路可以指定对应的原生档位。',
        'reasoning.add': '新增接力档位',
        'reasoning.new': '新档位',
        'reasoning.auto': '恢复自动档位',
        'reasoning.alias': '会话可选档位',
        'reasoning.name': '档位名称',
        'reasoning.same': '自动匹配同名档',
        'reasoning.unsupported': '同名档不可用',
        'reasoning.stale': '当前不可用',
        'reasoning.empty': '当前没有可选档位。可以手动添加。',
        'reasoning.unavailable': '至少为一个模型指定可用档位，才会在会话菜单里显示。',
        'reasoning.manual': '填写上游接受的档位',
        'reasoning.failed': '暂时无法读取原生档位',
        'reasoning.up': '上移档位',
        'reasoning.down': '下移档位',
        'session.section': '优先加速会话',
        'session.hint': '快组优先给排在前面的会话。用 ↑ ↓ 调整顺序，再点保存。',
        'session.up': '提高优先级',
        'session.down': '降低优先级',
        'session.empty': '暂无会话。',
        'session.untitled': '新会话',
        'session.unavailable': '未找到的会话',
        'session.search': '搜索会话名称',
        'session.noMatch': '没有匹配的会话。',
        'session.byId': '按会话 ID 添加',
        'session.mark': '优先加速',
        'session.unmark': '取消优先加速',
        'session.critical': '关键',
        'session.live': '活动',
        'session.offline': '未加载',
        'session.input': '粘贴会话 ID',
        'session.add': '标记',
        'runtime.section': '运行状态',
        'runtime.active': '活动',
        'runtime.queued': '排队',
        'runtime.affinity': '亲和',
        'runtime.recent': '最近事件',
        'failure.history': '上游请求记录',
        'failure.more': '显示更多记录',
        'failure.runningRetry': '等待重试',
        'failure.routeNext': '回退中',
        'failure.done': '已接续',
        'failure.completed': '请求成功',
        'failure.cancelled': '已取消',
        'failure.queue_closed': '排队结束',
        'failure.queue': '排队',
        'failure.billing_not_sent': '本次不涉及上游推理计费',
        'failure.billing_unverified': '计费状态未核实',
        'failure.stopped': '已停止',
        'failure.transport': '连接异常',
        'failure.streamClosed': '响应流提前关闭',
        'failure.httpUnknown': 'HTTP 状态未记录',
        'failure.httpHint': 'DSH 错误提示',
        'failure.timeout': '超时',
        'failure.limited': '限流',
        'failure.error': '请求失败',
        'history.switches': '线路切换',
        'history.noSwitch': '启用记录后暂无线路切换',
        'history.switchCount': '已切换 {count} 次',
        'history.trackedSince': '从 {time} 开始记录',
        'history.base': '新请求分配到常用线路',
        'history.base_available': '常用线路有空位',
        'history.overflow': '新请求顺延到后续组',
        'history.priority_swap': '按优先顺序换位',
        'history.recovery': '尝试已恢复可接单的线路',
        'history.fallback': '原线路失败后回退',
        'failure.prepare': '准备请求',
        'failure.terminal': 'DSH 返回异常结束',
        'failure.stream': '读取响应',
        'failure.request': '请求',
        'failure.retry_regular': '排队等常用线路重试',
        'failure.retry_transport': '等待传输错误同线重试',
        'failure.retry_fast': '冷却后重试快速线路',
        'failure.try_next': '按顺位换线路',
        'failure.no_route': '没有其他可用线路',
        'failure.partial_output': '输出已开始，停止自动重放',
        'failure.request_rejected': '交由 DSH 处理当前请求',
        'failure.attempts_exhausted': '已用完本次重试和回退机会',
        'failure.no_safe_retry': '无法安全自动重试',
        'failure.submission_uncertain': '上游处理结果未确认，已停止自动重试',
        'failure.submission_not_sent': '本次尝试未发送',
        'failure.submission_submitted': '已确认提交',
        'failure.submission_unknown': '提交状态未知',
        'failure.recovered': '请求已成功接续',
        'failure.attempt': '第 {count} 次尝试',
        'failure.capacity': '{count} 个模型请求在途',
        'failure.protected': '{count} 个名额保留中',
        'failure.recoveryTrial': '用原请求确认恢复',
        'runtime.none': '目前没有接力请求。',
        'runtime.waiting': '排队中 · 等待线路',
        'runtime.waitingSwap': '排队中 · 等待换位',
        'runtime.waitingFast': '排队中 · 等待快线名额',
        'runtime.waitingRecovery': '排队中 · 等待常用线路恢复',
        'runtime.queueResumed': '已跨重载接续排队',
        'runtime.queueHandoff': '等待重载接续',
        'runtime.queueOutcomes': '排队结束记录',
        'runtime.queue_cancelled': '已取消',
        'runtime.queue_rejected': '已退出队列',
        'runtime.queue_closed': '接力已关闭',
        'runtime.queue_reload_timeout': '重载未完成',
        'runtime.sessions': '个会话运行中',
        'runtime.requests': '个模型请求',
        'runtime.between': '会话运行中 · 请求间隙',
        'runtime.unknown': '会话运行中 · 请求状态待同步',
        'runtime.nativeRunning': 'DSH 会话运行中 · 接力状态待同步',
        'runtime.hostRequest': '模型请求进行中 · 线路待确认',
        'runtime.hostReasoning': '推理中 · 线路待确认',
        'runtime.reasoning': '推理中',
        'runtime.completed': '最近完成',
        'runtime.protected': '保护中',
        'runtime.noProtection': '暂无会话处于线路保护期',
        'runtime.anonymous': '未关联会话的请求',
        'global.section': '全局',
        'global.switchBack': '回切保护期',
        'global.switchBack.hint': '这一轮会话结束后才开始计时，名额为原会话保留这段时间。优先换位可以立即交接。',
        'global.retry': '常用线路重试',
        'global.retryInterval': '重试间隔',
        'global.retryAttempts': '最多重试次数',
        'global.reachabilityInterval': '后台检查间隔',
        'global.stopWaiting': '停止排队',
        'global.waitingRecovery': '排队重试中',
        'global.recoverySkipped': '已停止排队',
        'global.retriesExhausted': '排队重试已用完',
        'global.backgroundRecovery': '后台检查中',
        'global.reachable': '端点可达',
        'global.unreachable': '端点无响应',
        'global.reachabilityUnavailable': '无可检查的端点',
        'global.retryHint': '遇到限流或服务端错误时先排队等恢复。重试用完后按线路顺位分配。次数设为 0 可直接顺延。',
        'global.transportRetry': '传输错误重试',
        'global.transportRetryHint': '默认关闭。将次数设为正数可在开始输出前遇到传输错误时重试。若上游已收到原请求，重试可能重复计费。',
        'route.pauseSource': '暂停',
        'route.resumeSource': '恢复',
        'route.paused': '已暂停',
        'route.toggleSourceHint': '保存后生效，适用于此账号下的所有线路',
        'global.seconds': '秒',
        'global.minutes': '分钟',
        'secret.title': '设置托管凭据',
        'secret.hint': '只写入 DSH 凭据服务，不会显示回来。',
        'secret.value': '秘密值',
        'secret.save': '写入',
        'error.load': '读取设置失败',
        'error.save': '保存失败',
        'dirty': '有未保存的修改',
      },
      en: {
        'panel.title': 'Account Relay',
        'panel.subtitle': 'Route through models already configured in DSH in group order.',
        'editor.models': 'Relay models',
        'editor.routes': 'Route groups',
        'tier.number': 'Priority group',
        'tier.add': 'New priority group',
        'tier.addPeer': 'Add to this group',
        'tier.move': 'Move to priority group',
        'tier.new': 'New priority group',
        'editor.acceleration': 'Fast groups',
        'tier.accelerator': 'Fast group',
        'tier.chooseAccelerators': 'Mark fast groups from the list above. Requests follow group order, with priority sessions eligible to swap into a fast group.',
        'tier.duplicate': 'The destination already includes the same model. Remove the duplicate before changing groups.',
        'editor.manage': 'Manage relay model',
        'editor.sources': 'Advanced sources',
        'editor.sessionCount': 'marked',
        'editor.matchAll': 'All sources',
        'editor.manualPick': 'Use a manual source',
        'editor.modelId': 'Upstream model ID',
        'editor.addSelected': 'Add route',
        'editor.noRoute': 'Pick a DSH model as the preferred route. You can add fallbacks next.',
        'editor.orderHint': 'The first available group takes the request and gives it to its least busy account.',
        'editor.awaiting': 'waiting',
        'editor.requests': 'active',
        'editor.protectOff': 'Off',
        'common.loading': 'Loading…',
        'common.retry': 'Retry',
        'common.save': 'Save',
        'common.saving': 'Saving…',
        'common.saved': 'Saved',
        'common.cancel': 'Cancel',
        'common.delete': 'Delete',
        'common.advanced': 'Advanced',
        'common.enabled': 'Enabled',
        'common.none': 'Not configured',
        'common.refresh': 'Refresh',
        'empty.title': 'No relay model yet',
        'empty.hint': 'Create one, then pick an existing DSH provider and model.',
        'empty.action': 'Create relay model',
        'empty.lines': 'This relay model has no routes yet. Pick an existing DSH model to start.',
        'model.add': 'Add relay model',
        'model.name': 'Name',
        'model.delete.confirm': 'Delete this relay model?',
        'model.routes': 'Routes (tried in order)',
        'model.route.add': 'Pick DSH model',
        'model.noSource': 'Source unavailable',
        'route.concurrency': 'Concurrency',
        'route.shared': 'All routes of one provider share this concurrency',
        'source.title': 'Choose a DSH provider and model',
        'source.hint': 'Uses the settings and credentials already configured in DSH.',
        'source.search': 'Search models',
        'source.empty': 'The DSH model catalog is empty.',
        'source.loading': 'Reading the DSH model catalog…',
        'source.error': 'Failed to read the DSH model catalog',
        'source.retry': 'Reload',
        'source.provider': 'Provider',
        'source.noModel': 'No matching model',
        'account.section': 'Sources and concurrency',
        'account.hint': 'Models under one provider share a concurrency limit; different providers count separately.',
        'account.empty': 'Pick a model and its source and shared concurrency appear here.',
        'account.native': 'DSH provider',
        'account.manual': 'Manual source',
        'account.addManual': 'Add manual source',
        'account.label': 'Name',
        'account.baseURL': 'Base URL',
        'account.protocol': 'Protocol',
        'account.credentialMode': 'Credential source',
        'account.managed': 'Plugin-managed',
        'account.external': 'External reference',
        'account.credentialRef': 'Credential reference',
        'account.setSecret': 'Set managed credential',
        'account.clearSecret': 'Delete managed credential',
        'account.secretConfigured': 'Credential configured',
        'account.secretMissing': 'Credential missing',
        'account.delete.confirm': 'Delete this manual source? Routes using it will stop working.',
        'account.orphan': 'Deleted or disabled',
        'concurrency.title': 'Adjust concurrency',
        'concurrency.hint': 'All relay routes of this provider share this limit.',
        'concurrency.value': 'Concurrency',
        'concurrency.unlimited': 'No concurrency limit',
        'concurrency.upstreamLimit': 'Limits set by the provider still apply.',
        'reasoning.title': 'Reasoning effort mappings',
        'reasoning.hint': 'Choose a relay effort in each DSH session. Set the corresponding upstream effort for each route.',
        'reasoning.add': 'Add relay effort',
        'reasoning.new': 'New effort',
        'reasoning.auto': 'Restore automatic efforts',
        'reasoning.alias': 'Session effort',
        'reasoning.name': 'Effort name',
        'reasoning.same': 'Match by ID',
        'reasoning.unsupported': 'No matching effort ID',
        'reasoning.stale': 'Currently unavailable',
        'reasoning.empty': 'No available efforts. You can add one manually.',
        'reasoning.unavailable': 'Map at least one available model effort to show this option in sessions.',
        'reasoning.manual': 'Enter the effort supported by this model',
        'reasoning.failed': 'Could not load native efforts',
        'reasoning.up': 'Move effort up',
        'reasoning.down': 'Move effort down',
        'session.section': 'Prioritized sessions',
        'session.hint': 'Fast slots go to sessions higher on this list first. Use ↑ and ↓ to reorder, then save.',
        'session.up': 'Raise priority',
        'session.down': 'Lower priority',
        'session.empty': 'No sessions.',
        'session.untitled': 'New session',
        'session.unavailable': 'Session unavailable',
        'session.search': 'Search session names',
        'session.noMatch': 'No matching sessions.',
        'session.byId': 'Add by session ID',
        'session.mark': 'Prioritize',
        'session.unmark': 'Remove priority',
        'session.critical': 'Critical',
        'session.live': 'Live',
        'session.offline': 'Not loaded',
        'session.input': 'Paste a session id',
        'session.add': 'Mark',
        'runtime.section': 'Runtime',
        'runtime.active': 'active',
        'runtime.queued': 'queued',
        'runtime.affinity': 'affinity',
        'runtime.recent': 'Recent events',
        'failure.history': 'Upstream request history',
        'failure.more': 'Show more requests',
        'failure.runningRetry': 'Waiting for retry',
        'failure.routeNext': 'Falling back',
        'failure.done': 'Resumed',
        'failure.completed': 'Completed',
        'failure.cancelled': 'Cancelled',
        'failure.queue_closed': 'Queue ended',
        'failure.queue': 'Queue',
        'failure.billing_not_sent': 'No upstream inference billing for this attempt',
        'failure.billing_unverified': 'Billing unverified',
        'failure.stopped': 'Stopped',
        'failure.transport': 'Connection error',
        'failure.streamClosed': 'Response stream ended early',
        'failure.httpUnknown': 'HTTP status unavailable',
        'failure.httpHint': 'DSH error hint',
        'failure.timeout': 'Timed out',
        'failure.limited': 'Rate limited',
        'failure.error': 'Request failed',
        'history.switches': 'Route changes',
        'history.noSwitch': 'No route changes since tracking started',
        'history.switchCount': '{count} route changes',
        'history.trackedSince': 'Tracking started {time}',
        'history.base': 'New request assigned to a regular route',
        'history.base_available': 'Regular slot available',
        'history.overflow': 'New request sent to a later group',
        'history.priority_swap': 'Priority handoff',
        'history.recovery': 'Testing regular route recovery',
        'history.fallback': 'Fallback after failure',
        'failure.prepare': 'Preparing request',
        'failure.terminal': 'DSH reported an errored response',
        'failure.stream': 'Reading response',
        'failure.request': 'Request',
        'failure.retry_regular': 'Queued for a regular route retry',
        'failure.retry_transport': 'Waiting to retry same route after transport error',
        'failure.retry_fast': 'Retry fast route after cooldown',
        'failure.try_next': 'Move to the next route',
        'failure.no_route': 'No other route available',
        'failure.partial_output': 'Output already started. Automatic replay stopped.',
        'failure.request_rejected': 'Passed to DSH for request handling',
        'failure.attempts_exhausted': 'Retries and fallback routes exhausted',
        'failure.no_safe_retry': 'Cannot retry safely',
        'failure.submission_uncertain': 'Upstream outcome unconfirmed. Automatic retry stopped.',
        'failure.submission_not_sent': 'This attempt was not sent',
        'failure.submission_submitted': 'Submission confirmed',
        'failure.submission_unknown': 'Submission status unknown',
        'failure.recovered': 'Request resumed successfully',
        'failure.attempt': 'Attempt {count}',
        'failure.capacity': '{count} model requests in flight',
        'failure.protected': '{count} reserved slots',
        'failure.recoveryTrial': 'Recovery trial using the original request',
        'runtime.none': 'No relay requests yet.',
        'runtime.waiting': 'Queued · waiting for a route',
        'runtime.waitingSwap': 'Queued · waiting for a priority swap',
        'runtime.waitingFast': 'Queued · waiting for a fast slot',
        'runtime.waitingRecovery': 'Queued · waiting for a regular route to recover',
        'runtime.queueResumed': 'Queue restored after reload',
        'runtime.queueHandoff': 'Waiting for reload',
        'runtime.queueOutcomes': 'Queue outcomes',
        'runtime.queue_cancelled': 'Cancelled',
        'runtime.queue_rejected': 'Removed from queue',
        'runtime.queue_closed': 'Relay closed',
        'runtime.queue_reload_timeout': 'Reload did not finish',
        'runtime.sessions': 'sessions running',
        'runtime.requests': 'model requests',
        'runtime.between': 'Session running · between model requests',
        'runtime.unknown': 'Session running · request status syncing',
        'runtime.nativeRunning': 'DSH session running · relay status syncing',
        'runtime.hostRequest': 'Model request in progress · route unconfirmed',
        'runtime.hostReasoning': 'Reasoning · route unconfirmed',
        'runtime.reasoning': 'Reasoning',
        'runtime.completed': 'Recently completed',
        'runtime.protected': 'Protected',
        'runtime.noProtection': 'No sessions are in the route protection period',
        'runtime.anonymous': 'Request without a session',
        'global.section': 'Global',
        'global.switchBack': 'Switch-back protection',
        'global.switchBack.hint': 'The timer starts when the session turn ends. The slot stays reserved for that session during this period. Priority swaps can hand off immediately.',
        'global.retry': 'Regular route retries',
        'global.retryInterval': 'Retry interval',
        'global.retryAttempts': 'Maximum retries',
        'global.reachabilityInterval': 'Background check interval',
        'global.stopWaiting': 'Stop queueing',
        'global.waitingRecovery': 'Retrying while requests wait',
        'global.recoverySkipped': 'Queueing skipped',
        'global.retriesExhausted': 'Queue retries exhausted',
        'global.backgroundRecovery': 'Checking in the background',
        'global.reachable': 'Endpoint reachable',
        'global.unreachable': 'Endpoint unresponsive',
        'global.reachabilityUnavailable': 'No endpoint available to check',
        'global.retryHint': 'Wait for a regular route after rate limits or server errors, then follow the route order when retries run out. Set retries to 0 to skip this wait.',
        'global.transportRetry': 'Transport error retries',
        'global.transportRetryHint': 'Off by default. Set a positive retry count to retry transport errors before output starts. If the provider received the original request, retries may incur duplicate charges.',
        'route.pauseSource': 'Pause',
        'route.resumeSource': 'Resume',
        'route.paused': 'Paused',
        'route.toggleSourceHint': 'Applies to every route on this account after saving',
        'global.seconds': 'seconds',
        'global.minutes': 'minutes',
        'secret.title': 'Set managed credential',
        'secret.hint': 'Written to the DSH credential service and never echoed.',
        'secret.value': 'Secret value',
        'secret.save': 'Write',
        'error.load': 'Failed to read settings',
        'error.save': 'Save failed',
        'dirty': 'Unsaved changes',
      },
    }

    let translate = key => DICT.zh[key] ?? key
    const t = key => translate(key)

    function clone(value) {
      return JSON.parse(JSON.stringify(value))
    }

    async function api(path, body) {
      const response = await fetch(`/account-relay/api/${path}`, body === undefined
        ? { cache: 'no-store' }
        : {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify(body),
            cache: 'no-store',
          })
      let payload = {}
      try {
        payload = await response.json()
      } catch {
        payload = {}
      }
      if (!response.ok) {
        const error = new Error(payload.error ?? `HTTP ${response.status}`)
        error.errors = Array.isArray(payload.errors) ? payload.errors : []
        throw error
      }
      return payload
    }

    function errorText(error) {
      const head = error instanceof Error ? error.message : String(error)
      return Array.isArray(error?.errors) && error.errors.length > 0 ? `${head}：${error.errors.join('；')}` : head
    }

    const PANEL_STYLE = `
      .relay-panel {
        --relay-surface: var(--dsw-alias-bg-layer-1, #fff);
        --relay-canvas: var(--dsw-alias-bg-base, #f8f9fc);
        --relay-border: var(--dsw-alias-border-l1, #dde2ec);
        --relay-text: var(--dsw-alias-label-primary, #182235);
        --relay-muted: var(--dsw-alias-label-secondary, #566276);
        --relay-accent: #3665dd;
        --relay-tint: color-mix(in srgb, var(--relay-accent) 8%, var(--relay-surface));
        container: account-relay / inline-size;
        accent-color: var(--relay-accent);
      }
      .relay-panel button:focus-visible, .relay-panel input:focus-visible,
      .relay-panel select:focus-visible, .relay-panel summary:focus-visible {
        outline: 2px solid var(--relay-accent);
        outline-offset: 2px;
      }
      .relay-panel button:disabled { cursor: default !important; opacity: .44; }
      .relay-shell {
        box-sizing: border-box;
        width: min(1100px, 100%);
        margin-inline: auto;
        padding: 34px 28px 48px;
      }
      .relay-page-head, .relay-section-head, .relay-model-head {
        display: flex;
        justify-content: space-between;
        align-items: center;
        flex-wrap: wrap;
        gap: 12px;
        min-width: 0;
      }
      .relay-page-head { margin-bottom: 25px; }
      .relay-page-head h1 { margin: 0; font-size: clamp(22px, 3cqi, 28px); line-height: 1.2; font-weight: 680; }
      .relay-page-head p { margin: 7px 0 0; font-size: 13px; color: var(--relay-muted); }
      .relay-header-actions, .relay-actions {
        display: flex;
        align-items: center;
        flex-wrap: wrap;
        gap: 8px;
      }
      .relay-header-actions [role=status] { font-size: 12px; color: var(--relay-muted); }
      .relay-workspace {
        display: grid;
        grid-template-columns: minmax(0,1fr) minmax(220px,258px);
        align-items: start;
        gap: 20px;
      }
      .relay-main, .relay-side, .relay-route-list {
        min-width: 0;
        display: flex;
        flex-direction: column;
        gap: 12px;
      }
      .relay-model-list {
        display: flex;
        flex-wrap: wrap;
        gap: 4px;
        border-bottom: 1px solid var(--relay-border);
        margin-bottom: 14px;
      }
      .relay-model-tab {
        flex: 0 1 auto;
        min-width: 0;
        max-width: 100%;
        overflow-wrap: anywhere;
        appearance: none;
        color: var(--relay-muted);
        background: transparent;
        border: 0;
        border-bottom: 2px solid transparent;
        padding: 10px 12px;
        cursor: pointer;
        font: inherit;
        font-size: 13px;
      }
      .relay-model-tab:hover { color: var(--relay-text); background: var(--relay-tint); }
      .relay-model-tab[aria-pressed=true] { color: var(--relay-text); border-bottom-color: var(--relay-accent); font-weight: 650; }
      .relay-card, .relay-side > details {
        box-sizing: border-box;
        min-width: 0;
        background: var(--relay-surface);
        border: 1px solid var(--relay-border);
        border-radius: 12px;
      }
      .relay-card { padding: 16px; }
      .relay-model-head { align-items: end; padding-bottom: 14px; border-bottom: 1px solid var(--relay-border); }
      .relay-model-head label:first-child { flex-grow: 2 !important; }
      .relay-group { margin-top: 16px; }
      .relay-group h3, .relay-section-head h2 { margin: 0; font-size: 14px; font-weight: 650; }
      .relay-group .relay-section-head { margin-bottom: 9px; }
      .relay-route-list { gap: 0; }
      .relay-route-list li, .relay-route-list { margin: 0; padding: 0; list-style: none; }
      .relay-route-list li + li { border-top: 1px solid var(--relay-border); }
      .relay-route {
        display: flex;
        flex-wrap: wrap;
        align-items: center;
        min-width: 0;
        gap: 9px 11px;
        padding: 10px 0;
      }
      .relay-tier { border: 1px solid var(--relay-border); border-radius: 9px; margin-top: 10px; }
      .relay-tier-head {
        display: flex;
        justify-content: space-between;
        align-items: center;
        flex-wrap: wrap;
        gap: 6px 10px;
        padding: 8px 11px;
        border-bottom: 1px solid var(--relay-border);
        background: color-mix(in srgb, var(--relay-accent) 5%, var(--relay-surface));
        border-radius: 8px 8px 0 0;
      }
      .relay-tier-head h4 { margin: 0; font-size: 12px; font-weight: 650; }
      .relay-group-options { display: flex; flex-wrap: wrap; gap: 8px; margin-top: 10px; }
      .relay-group-option {
        display: inline-flex; align-items: center; gap: 5px;
        min-height: 30px; padding: 0 8px; border: 1px solid var(--relay-border);
        border-radius: 6px; font-size: 12px; cursor: pointer;
      }
      .relay-group-option:has(:checked) {
        background: color-mix(in srgb, var(--relay-accent) 8%, var(--relay-surface));
      }
      .relay-route-list { padding-inline: 11px; }
      .relay-tier-control {
        color: var(--relay-muted);
        background: var(--relay-surface);
        border: 1px solid var(--relay-border);
        padding: 4px 5px;
        border-radius: 6px;
        font: inherit;
        font-size: 12px;
        max-width: 100%;
      }

      .relay-route-text { min-width: 0; flex: 1 1 140px; }
      .relay-route-text strong { display: block; overflow-wrap: anywhere; font-size: 13px; font-weight: 610; }
      .relay-route-text small { display: block; margin-top: 2px; color: var(--relay-muted); overflow-wrap: anywhere; font-size: 12px; }
      .relay-route-actions { display: flex; align-items: center; flex-wrap: wrap; gap: 5px; }
      .relay-icon-button {
        display: inline-grid;
        place-items: center;
        min-width: 30px;
        min-height: 32px;
        padding: 3px;
        border: 1px solid transparent;
        border-radius: 6px;
        background: transparent;
        color: var(--relay-muted);
        font: inherit;
        font-size: 15px;
        line-height: 1;
        cursor: pointer;
      }
      .relay-icon-button:hover:enabled { background: var(--relay-tint); color: var(--relay-text); }
      .relay-icon-button[data-destructive=true]:hover:enabled { color: var(--dsw-alias-state-error-primary,#b42318); }
      .relay-placeholder {
        display: grid;
        justify-items: start;
        gap: 10px;
        padding: 17px;
        background: var(--relay-tint);
        border-radius: 8px;
      }
      .relay-placeholder p { margin: 0; color: var(--relay-muted); font-size: 13px; line-height: 1.55; }
      .relay-subsettings { margin-top: 12px; padding-top: 12px; border-top: 1px solid var(--relay-border); }
      .relay-side > details > summary {
        cursor: pointer;
        padding: 13px 14px;
        color: var(--relay-text);
        font-weight: 620;
        font-size: 13px;
        overflow-wrap: anywhere;
      }
      .relay-side > details[open] > summary { border-bottom: 1px solid var(--relay-border); }
      .relay-side > details > .relay-details-body { display: flex; flex-direction: column; gap: 10px; padding: 12px 14px; }
      .relay-side .relay-card h2 { font-size: 13px; }
      .relay-side-meta { margin-left: 6px; color: var(--relay-muted); font-size: 12px; font-weight: 400; }
      .relay-priority-content { display: flex; flex-direction: column; gap: 9px; padding: 10px 0 0; }
      .relay-session-list { display: grid; gap: 8px; max-height: 290px; overflow: auto; }
      .relay-session-row { display: flex; align-items: center; flex-wrap: wrap; justify-content: space-between; gap: 6px; min-width: 0; padding-bottom: 6px; border-bottom: 1px solid var(--relay-border); }
      .relay-session-row span { font-size: 12px; overflow-wrap: anywhere; min-width: 0; }
      .relay-session-list .relay-session-row { padding: 5px 8px; }
      .relay-session-list .relay-session-row[data-priority="true"] {
        border: 1px solid color-mix(in srgb, var(--relay-accent) 34%, var(--relay-border));
        background: color-mix(in srgb, var(--relay-accent) 9%, var(--relay-surface));
        border-radius: 7px;
        box-shadow: inset 3px 0 var(--relay-accent);
      }
      .relay-session-row[data-priority="true"] .relay-session-title { font-weight: 650; }
      .relay-session-label, .relay-session-actions { display: flex; align-items: center; gap: 6px; min-width: 0; }
      .relay-session-label { flex: 1 1 130px; }
      .relay-session-actions { flex-wrap: wrap; }
      .relay-session-label .relay-session-rank { flex: 0 0 auto; min-width: 2ch; color: var(--relay-muted); font-variant-numeric: tabular-nums; }
      .relay-session-actions .relay-session-move { min-width: 32px; padding-inline: 5px; }
      .relay-runtime-list { display: grid; gap: 5px; max-height: 300px; overflow: auto; margin: 0; padding: 0; list-style: none; }
      .relay-runtime-row { display: grid; gap: 3px; min-width: 0; padding: 8px 9px; border: 1px solid var(--relay-border); border-radius: 7px; }
      .relay-runtime-row[data-running="true"] { border-inline-start: 3px solid var(--relay-accent); }
      .relay-runtime-row strong, .relay-runtime-row span { min-width: 0; overflow-wrap: anywhere; font-size: 12px; }
      .relay-runtime-row strong { font-weight: 650; }
      .relay-runtime-row span { color: var(--relay-muted); }
      .relay-runtime-title { display: flex; align-items: center; justify-content: space-between; gap: 6px; flex-wrap: wrap; }
      .relay-runtime-row .relay-runtime-protected {
        padding: 2px 6px; border-radius: 5px; font-variant-numeric: tabular-nums;
        color: var(--relay-accent); background: color-mix(in srgb, var(--relay-accent) 9%, var(--relay-surface));
      }
      .relay-history { border-top: 1px solid var(--relay-border); font-size: 12px; line-height: 1.45; }
      .relay-history summary { cursor: pointer; }
      .relay-history > summary { padding-block: 10px; font-weight: 650; font-size: 13px; }
      .relay-history-list, .relay-history-attempts { list-style: none; margin: 0; padding: 0; }
      .relay-history-list { border-top: 1px solid var(--relay-border); }
      .relay-history-list > li { min-width: 0; border-bottom: 1px solid var(--relay-border); }
      .relay-history-entry > summary {
        display: grid; grid-template-columns: minmax(0, 1fr) auto; align-items: center; gap: 3px 8px;
        padding: 8px 0; list-style: none;
      }
      .relay-history-entry > summary::-webkit-details-marker { display: none; }
      .relay-history-entry > summary::after {
        content: ''; grid-column: 2; grid-row: 2; justify-self: end;
        width: 5px; height: 5px; margin-inline-end: 3px;
        border-inline-end: 1px solid currentColor; border-block-end: 1px solid currentColor;
        color: var(--relay-muted); transform: rotate(45deg);
      }
      .relay-history-entry[open] > summary::after { transform: rotate(225deg); }
      .relay-history-entry:not([open]) > .relay-history-attempts { display: none; }
      .relay-history-switch { display: grid; gap: 3px; overflow-wrap: anywhere; padding-block: 8px; }
      .relay-history-entry strong { font-weight: 650; overflow-wrap: anywhere; }
      .relay-history time { align-self: start; color: var(--relay-muted); font-size: 11px; font-variant-numeric: tabular-nums; }
      .relay-history-meta { display: flex; align-items: baseline; gap: 3px 8px; flex-wrap: wrap; min-width: 0; }
      .relay-history-meta, .relay-history-detail { color: var(--relay-muted); overflow-wrap: anywhere; }
      .relay-history-result { font-weight: 620; color: var(--relay-text); }
      .relay-history-result[data-result="recovered"],
      .relay-history-result[data-result="completed"] { color: var(--relay-accent); }
      .relay-history-attempts { margin: 0 0 9px; padding-inline-start: 9px; border-inline-start: 2px solid var(--relay-border); }
      .relay-history-attempts li + li { margin-top: 9px; }
      .relay-history-attempt-head { display: flex; justify-content: space-between; align-items: baseline; flex-wrap: wrap; gap: 2px 8px; }
      .relay-history-more { margin-top: 8px; }
      .relay-protection-input { display: flex; width: min(130px, 100%); align-items: center; gap: 6px; }
      .relay-protection-input span { color: var(--relay-muted); white-space: nowrap; font-size: 12px; }
      .relay-picker-search { margin-top: 2px; }
      .relay-picker-model { display: flex; justify-content: space-between; gap: 10px; align-items: center; width: 100%; }
      .relay-picker-model strong { font-size: 13px; font-weight: 600; overflow-wrap: anywhere; }
      .relay-picker-model small { font-size: 12px; color: var(--relay-muted); text-align: right; overflow-wrap: anywhere; }
      @container account-relay (max-width: 740px) {
        .relay-shell { padding: 22px 16px 36px; }
        .relay-page-head { margin-bottom: 18px; }
        .relay-workspace { grid-template-columns: minmax(0, 1fr); gap: 14px; }
      }
      @container account-relay (max-width: 430px) {
        .relay-model-head { align-items: stretch; }
        .relay-model-head > label { flex: 1 1 100% !important; }
        .relay-card { padding: 13px; }
        .relay-route-actions { flex-basis: 100%; }
      }
    `

    const S = {
      root: { display: 'flex', flexDirection: 'column', height: '100%', minWidth: 0, background: 'var(--dsw-alias-bg-base)', color: 'var(--dsw-alias-label-primary)' },
      header: { position: 'sticky', top: 0, zIndex: 5, display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 10, padding: '14px 18px', background: 'var(--dsw-alias-bg-layer-1)', borderBottom: '1px solid var(--dsw-alias-border-l1)' },
      title: { margin: 0, fontSize: 17, fontWeight: 600, lineHeight: 1.3 },
      subtitle: { margin: '2px 0 0', fontSize: 12, color: 'var(--dsw-alias-label-secondary)' },
      body: { flex: '1 1 auto', overflow: 'auto', padding: '14px 18px 40px', display: 'flex', flexDirection: 'column', gap: 16 },
      section: { display: 'flex', flexDirection: 'column', gap: 8, minWidth: 0 },
      sectionHead: { display: 'flex', flexWrap: 'wrap', alignItems: 'baseline', gap: 8 },
      sectionTitle: { margin: 0, fontSize: 14, fontWeight: 600 },
      hint: { margin: 0, fontSize: 12, color: 'var(--dsw-alias-label-secondary)', lineHeight: 1.5 },
      card: { minWidth: 0, border: '1px solid var(--dsw-alias-border-l1)', background: 'var(--dsw-alias-bg-layer-1)', borderRadius: 10, padding: 12, display: 'flex', flexDirection: 'column', gap: 10 },
      row: { display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 8, minWidth: 0 },
      field: { display: 'flex', flexDirection: 'column', gap: 4, minWidth: 0 },
      fieldRow: { flex: '1 1 160px' },
      fieldNarrow: { display: 'flex', flexDirection: 'column', gap: 4, flex: '0 1 110px', minWidth: 82 },
      label: { fontSize: 12, color: 'var(--dsw-alias-label-secondary)' },
      input: { width: '100%', boxSizing: 'border-box', minWidth: 0, padding: '6px 8px', fontSize: 13, color: 'var(--dsw-alias-label-primary)', background: 'var(--dsw-alias-bg-base)', border: '1px solid var(--dsw-alias-border-l1)', borderRadius: 7 },
      select: { width: '100%', boxSizing: 'border-box', padding: '6px 8px', fontSize: 13, color: 'var(--dsw-alias-label-primary)', background: 'var(--dsw-alias-bg-base)', border: '1px solid var(--dsw-alias-border-l1)', borderRadius: 7 },
      button: { appearance: 'none', padding: '5px 10px', fontSize: 12, lineHeight: '18px', color: 'var(--dsw-alias-label-primary)', background: 'var(--dsw-alias-bg-layer-2)', border: '1px solid var(--dsw-alias-border-l1)', borderRadius: 7, cursor: 'pointer' },
      primary: { appearance: 'none', padding: '6px 14px', fontSize: 12.5, lineHeight: '18px', color: '#fff', background: 'var(--dsw-alias-brand-primary)', border: '1px solid transparent', borderRadius: 7, cursor: 'pointer' },
      danger: { appearance: 'none', padding: '5px 10px', fontSize: 12, lineHeight: '18px', color: 'var(--dsw-alias-state-error-primary)', background: 'transparent', border: '1px solid var(--dsw-alias-state-error-primary)', borderRadius: 7, cursor: 'pointer' },
      badge: { display: 'inline-flex', alignItems: 'center', gap: 4, padding: '1px 7px', fontSize: 11, lineHeight: '18px', borderRadius: 999, border: '1px solid var(--dsw-alias-border-l1)', color: 'var(--dsw-alias-label-secondary)' },
      badgeOk: { color: 'var(--dsw-alias-state-success-primary)', borderColor: 'var(--dsw-alias-state-success-primary)' },
      badgeWarn: { color: 'var(--dsw-alias-state-warn-primary)', borderColor: 'var(--dsw-alias-state-warn-primary)' },
      badgeError: { color: 'var(--dsw-alias-state-error-primary)', borderColor: 'var(--dsw-alias-state-error-primary)' },
      mono: { fontFamily: 'var(--ds-font-family-code)', fontSize: 11, color: 'var(--dsw-alias-label-secondary)', wordBreak: 'break-all' },
      banner: { margin: '0 0 14px', padding: '8px 12px', fontSize: 12.5, borderRadius: 8, border: '1px solid var(--dsw-alias-state-error-primary)', color: 'var(--dsw-alias-state-error-primary)', background: 'var(--dsw-alias-bg-layer-1)' },
      notice: { margin: '0 18px', marginTop: 10, padding: '8px 12px', fontSize: 12.5, borderRadius: 8, border: '1px solid var(--dsw-alias-state-success-primary)', color: 'var(--dsw-alias-state-success-primary)', background: 'var(--dsw-alias-bg-layer-1)' },
      empty: { padding: 14, fontSize: 12.5, color: 'var(--dsw-alias-label-secondary)', border: '1px dashed var(--dsw-alias-border-l2)', borderRadius: 9 },
      route: { display: 'flex', flexWrap: 'wrap', gap: 6, alignItems: 'center', padding: '6px 8px', border: '1px solid var(--dsw-alias-border-l1)', borderRadius: 8, background: 'var(--dsw-alias-bg-base)' },
      routeIndex: { width: 18, fontSize: 11, color: 'var(--dsw-alias-label-secondary)', textAlign: 'center' },
      sourceName: { minWidth: 0, flex: '1 1 180px' },
      sourceTitle: { fontSize: 13, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' },
      sourceMeta: { fontSize: 11, color: 'var(--dsw-alias-label-secondary)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' },
      spacer: { flex: '1 1 auto' },
      modalLayer: { position: 'fixed', inset: 0, zIndex: 50, display: 'flex', alignItems: 'center', justifyContent: 'center', background: 'rgba(0,0,0,0.42)' },
      modal: { width: 'min(620px, calc(100vw - 32px))', maxHeight: 'min(720px, calc(100vh - 48px))', background: 'var(--dsw-alias-bg-overlay)', color: 'var(--dsw-alias-label-primary)', border: '1px solid var(--dsw-alias-border-l2)', borderRadius: 12, padding: 16, display: 'flex', flexDirection: 'column', gap: 10, boxShadow: '0 12px 40px rgba(0,0,0,0.28)', minHeight: 0 },
      modalBody: { display: 'flex', flexDirection: 'column', gap: 8, minHeight: 0, overflow: 'auto' },
      providerTab: { appearance: 'none', padding: '4px 10px', fontSize: 12, borderRadius: 999, border: '1px solid var(--dsw-alias-border-l1)', background: 'transparent', color: 'var(--dsw-alias-label-primary)', cursor: 'pointer' },
      providerTabActive: { background: 'var(--dsw-alias-brand-primary)', color: '#fff', borderColor: 'transparent' },
      modelButton: { textAlign: 'left', appearance: 'none', padding: '8px 10px', borderRadius: 8, border: '1px solid var(--dsw-alias-border-l1)', background: 'var(--dsw-alias-bg-base)', color: 'var(--dsw-alias-label-primary)', cursor: 'pointer', display: 'flex', flexDirection: 'column', gap: 2 },
      event: { display: 'flex', gap: 8, fontSize: 12, lineHeight: 1.5, color: 'var(--dsw-alias-label-secondary)', borderBottom: '1px solid var(--dsw-alias-border-l1)', paddingBottom: 4 },
    }

    function Glyph(props) {
      const size = props?.size || 16
      return h('svg', {
        viewBox: '0 0 16 16', width: size, height: size, fill: 'none', stroke: 'currentColor',
        strokeWidth: 1.3, strokeLinecap: 'round', strokeLinejoin: 'round', 'aria-hidden': 'true',
      }, [
        h('path', { key: 'a', d: 'M2.2 5.2h8.2l-1.9-1.9' }),
        h('path', { key: 'b', d: 'M13.8 10.8H5.6l1.9 1.9' }),
        h('path', { key: 'c', d: 'M2.2 5.2v4.1h2.1' }),
        h('path', { key: 'd', d: 'M13.8 10.8V6.7h-2.1' }),
      ])
    }

    function Field(props) {
      const field = props.narrow ? S.fieldNarrow : props.row ? { ...S.field, ...S.fieldRow } : S.field
      return h('label', { style: field },
        h('span', { style: S.label }, props.label), props.children)
    }

    function TextInput(props) {
      return h('input', {
        type: 'text', value: props.value, placeholder: props.placeholder, disabled: props.disabled,
        onChange: event => props.onChange(event.target.value), style: S.input, spellCheck: false,
      })
    }

    function NumberInput(props) {
      return h('input', {
        type: 'number', min: props.min, max: props.max, step: 1, value: props.value, disabled: props.disabled,
        'aria-label': props.ariaLabel,
        onChange: event => props.onChange(Number(event.target.value)), style: S.input,
      })
    }

    function Select(props) {
      return h('select', {
        value: props.value, disabled: props.disabled, onChange: event => props.onChange(event.target.value), style: S.select,
      }, props.options.map(option => h('option', { key: option.value, value: option.value }, option.label)))
    }

    function Toggle(props) {
      return h('label', { style: { ...S.row, gap: 6, fontSize: 12, cursor: 'pointer' } },
        h('input', { type: 'checkbox', checked: props.checked, onChange: event => props.onChange(event.target.checked) }),
        h('span', null, props.label))
    }

    function Badge(props) {
      const extra = props.tone === 'ok' ? S.badgeOk : props.tone === 'warn' ? S.badgeWarn : props.tone === 'error' ? S.badgeError : null
      return h('span', { style: { ...S.badge, ...(extra ?? {}) } }, props.children)
    }

    function accountOf(settings, id) {
      return settings.accounts.find(account => account.id === id)
    }

    function routeLabel(settings, catalog, accountId, upstreamModel, t) {
      const account = accountOf(settings, accountId)
      if (account === undefined) return { title: t('model.noSource'), meta: upstreamModel, account: null }
      if ((account.kind ?? 'manual') === 'native') {
        const provider = catalog?.providers?.find(entry => entry.id === account.provider)
        if (catalog !== null && provider === undefined) {
          return { title: `${account.label}（${t('model.noSource')}）`, meta: upstreamModel, account, missing: true }
        }
        const model = provider?.models?.find(entry => entry.id === upstreamModel)
        if (catalog !== null && provider !== undefined && model === undefined) {
          return { title: provider.name, meta: `${upstreamModel}（${t('model.noSource')}）`, account, missing: true }
        }
        return {
          title: provider?.name ?? account.label,
          meta: model?.name ?? upstreamModel,
          account,
          missing: false,
        }
      }
      return { title: account.label, meta: upstreamModel, account }
    }

    function SourcePicker(props) {
      const { catalog, loading, error, manualAccounts, onPick, onPickManual, onClose, onReload, t } = props
      const [providerId, setProviderId] = useState('')
      const [query, setQuery] = useState('')
      const [manualId, setManualId] = useState(manualAccounts[0]?.id ?? '')
      const [manualModel, setManualModel] = useState('')

      useEffect(() => {
        const dismiss = event => { if (event.key === 'Escape') onClose() }
        document.addEventListener('keydown', dismiss)
        return () => document.removeEventListener('keydown', dismiss)
      }, [onClose])

      const providers = catalog?.providers ?? []
      const search = query.trim().toLocaleLowerCase()
      const choices = providers
        .filter(provider => providerId === '' || provider.id === providerId)
        .flatMap(provider => provider.models
          .filter(model => search === '' || [provider.name, model.name, model.id].some(value => value.toLocaleLowerCase().includes(search)))
          .map(model => ({ provider, model })))

      return h('div', { style: S.modalLayer, onMouseDown: event => { if (event.target === event.currentTarget) onClose() } },
        h('div', { style: S.modal, role: 'dialog', 'aria-modal': 'true', 'aria-label': t('source.title') },
          h('div', { className: 'relay-section-head' },
            h('h2', null, t('source.title')),
            h('button', { type: 'button', style: S.button, onClick: onClose }, t('common.cancel'))),
          h('p', { style: S.hint }, t('source.hint')),
          h('input', {
            className: 'relay-picker-search', type: 'search', value: query, autoFocus: true,
            placeholder: t('source.search'), 'aria-label': t('source.search'), spellCheck: false,
            onChange: event => setQuery(event.target.value), style: S.input,
          }),
          providers.length < 2 ? null : h('div', { className: 'relay-actions' },
            [{ id: '', name: t('editor.matchAll') }, ...providers].map(provider => h('button', {
              key: provider.id, type: 'button', 'aria-pressed': providerId === provider.id,
              style: { ...S.providerTab, ...(providerId === provider.id ? S.providerTabActive : {}) },
              onClick: () => setProviderId(provider.id),
            }, provider.name))),
          h('div', { style: S.modalBody },
            loading && providers.length === 0
              ? h('div', { style: S.empty }, t('source.loading'))
              : error !== ''
                ? h('div', { style: S.row },
                    h('span', { style: S.hint }, t('source.error')),
                    h('button', { type: 'button', style: S.button, onClick: onReload }, t('source.retry')))
                : choices.length === 0
                  ? h('div', { style: S.empty }, providers.length === 0 ? t('source.empty') : t('source.noModel'))
                  : choices.map(({ provider, model }) => h('button', {
                      key: provider.id + '/' + model.id,
                      type: 'button', style: S.modelButton,
                      onClick: () => onPick(provider, model),
                    }, h('span', { className: 'relay-picker-model' },
                      h('strong', null, model.name),
                      h('small', null, provider.name))))),
          manualAccounts.length === 0 ? null : h('details', { className: 'relay-subsettings' },
            h('summary', { style: S.hint }, t('editor.manualPick')),
            h('div', { style: { ...S.row, marginTop: 10 } },
              h(Field, { label: t('account.manual'), row: true },
                h(Select, {
                  value: manualId, onChange: setManualId,
                  options: manualAccounts.map(account => ({ value: account.id, label: account.label })),
                })),
              h(Field, { label: t('editor.modelId'), row: true },
                h(TextInput, { value: manualModel, onChange: setManualModel })),
              h('button', {
                type: 'button', style: S.button, disabled: manualId === '' || manualModel.trim() === '',
                onClick: () => onPickManual(manualId, manualModel.trim()),
              }, t('editor.addSelected'))))))
    }

    function concurrencyLabel(value) {
      return value === null ? t('concurrency.unlimited') : t('route.concurrency') + ' ' + value
    }

    function routeTier(route, index) {
      return Number.isSafeInteger(route.tier) && route.tier >= 1 ? route.tier : index + 1
    }

    function makeDraft(settings) {
      const draft = clone(settings)
      for (const model of draft.models) {
        // Older panels numbered the two lists independently. Give existing
        // acceleration groups unique numbers without changing their roles or order.
        const used = new Set(model.lanes.map(routeTier))
        const acceleratorTiers = model.accelerators.map(routeTier)
        const renumber = new Map()
        let previous = 0
        for (const tier of [...new Set(acceleratorTiers)].sort((a, b) => a - b)) {
          let next = Math.max(tier, previous + 1)
          while (used.has(next)) next += 1
          renumber.set(tier, next)
          previous = next
        }
        for (const [index, route] of model.accelerators.entries()) {
          route.tier = renumber.get(acceleratorTiers[index])
        }
      }
      return draft
    }

    function sameRoute(left, right) {
      return left.accountId === right.accountId && left.upstreamModel === right.upstreamModel
    }

    function RouteRow(props) {
      const { route, tier, tierOptions, nextTier, settings, catalog, onTierChange, onRemove, onConcurrency, onToggleSource, t } = props
      const label = routeLabel(settings, catalog, route.accountId, route.upstreamModel, t)
      const account = label.account

      return h('li', null, h('div', { className: 'relay-route' },
        h('div', { className: 'relay-route-text' },
          h('strong', null, label.meta),
          h('small', null, label.title)),
        h('div', { className: 'relay-route-actions' },
          account === null || label.missing === true
            ? h(Badge, { tone: 'error' }, t('model.noSource'))
            : account.enabled === false ? h(Badge, null, t('route.paused')) : h('button', {
                type: 'button', style: S.button, title: t('route.shared'),
                onClick: () => onConcurrency(account),
              }, concurrencyLabel(account.concurrency)),
          account === null ? null : h('button', {
            type: 'button', style: S.button,
            title: t('route.toggleSourceHint'),
            'aria-label': t(account.enabled ? 'route.pauseSource' : 'route.resumeSource') + ' · ' + account.label,
            onClick: () => onToggleSource(account.id),
          }, t(account.enabled ? 'route.pauseSource' : 'route.resumeSource')),
          h('select', {
            className: 'relay-tier-control', value: tier,
            title: t('tier.move'), 'aria-label': t('tier.move') + ' · ' + label.meta,
            onChange: event => onTierChange(Number(event.target.value)),
          },
          tierOptions.map(option => h('option', { key: option, value: option }, t('tier.number') + ' ' + option)),
          h('option', { value: nextTier }, t('tier.new'))),
          h('button', {
            className: 'relay-icon-button', type: 'button', title: t('common.delete'),
            'aria-label': t('common.delete') + ' · ' + label.meta, 'data-destructive': true, onClick: onRemove,
          }, h('span', { 'aria-hidden': 'true' }, '×')))))
    }

    function ReasoningEditor({ model, settings, catalog, update, t }) {
      const [opened, setOpened] = useState(false)
      const [selectedId, setSelectedId] = useState(null)
      const [capabilities, setCapabilities] = useState(null)
      const routes = new Map()
      for (const lane of [...model.lanes, ...model.accelerators]) {
        const source = routeLabel(settings, catalog, lane.accountId, lane.upstreamModel, t)
        if (source.account === null || source.account.enabled === false) continue
        const key = JSON.stringify([lane.accountId, lane.upstreamModel])
        routes.set(key, { lane, source })
      }
      const query = JSON.stringify([...routes].flatMap(([key, { lane, source }]) =>
        source.account.kind === 'native' ? [[key, source.account.provider, lane.upstreamModel]] : []))
      useEffect(() => {
        if (!opened) return
        let active = true
        setCapabilities(null)
        void Promise.all(JSON.parse(query).map(async ([key, provider, modelId]) => {
          try {
            const params = new URLSearchParams({ provider, model: modelId })
            const result = await api('reasoning?' + params.toString())
            return [key, result.efforts]
          } catch {
            return [key, null]
          }
        })).then(results => {
          if (active) setCapabilities(new Map(results))
        })
        return () => { active = false }
      }, [opened, query])

      const automatic = []
      for (const levels of capabilities?.values() ?? []) {
        for (const [index, level] of (levels ?? []).entries()) {
          if (automatic.some(row => row.id === level.id)) continue
          const next = levels.slice(index + 1).find(item => automatic.some(row => row.id === item.id))
          const position = next === undefined ? automatic.length : automatic.findIndex(row => row.id === next.id)
          automatic.splice(position, 0, { id: level.id, name: level.name, routes: [] })
        }
      }
      const rows = model.reasoningMappings ?? automatic
      const selected = rows.find(row => row.id === selectedId) ?? rows[0]
      const effortFor = lane => selected?.routes.find(item => item.accountId === lane.accountId && item.upstreamModel === lane.upstreamModel)?.effort ?? ''
      const unavailable = selected !== undefined && capabilities !== null && ![...routes].some(([key, { lane, source }]) => {
        const effort = effortFor(lane)
        return source.account.kind === 'native'
          ? capabilities.get(key)?.some(level => level.id === (effort || selected.id))
          : effort.trim() !== ''
      })
      const edit = mutator => update({ reasoningMappings: mutator(rows) })
      const updateRow = patch => edit(items => items.map(row => row.id === selected.id ? { ...row, ...patch } : row))
      const add = () => {
        const id = 'effort-' + crypto.randomUUID()
        setSelectedId(id)
        edit(items => [...items, { id, name: t('reasoning.new'), routes: [] }])
      }
      const move = delta => {
        const index = rows.indexOf(selected)
        const reordered = rows.slice()
        const [moved] = reordered.splice(index, 1)
        reordered.splice(index + delta, 0, moved)
        edit(() => reordered)
      }
      const changeMapping = (lane, effort) => {
        const others = selected.routes.filter(item => item.accountId !== lane.accountId || item.upstreamModel !== lane.upstreamModel)
        updateRow({ routes: effort === '' ? others : [...others, { accountId: lane.accountId, upstreamModel: lane.upstreamModel, effort }] })
      }
      return h('details', { className: 'relay-subsettings relay-reasoning', onToggle: event => setOpened(event.currentTarget.open) },
        h('summary', { style: S.hint }, t('reasoning.title')),
        !opened ? null : h('div', { style: { marginTop: 10 } },
          h('p', { style: S.hint }, t('reasoning.hint')),
          h('div', { style: { ...S.row, marginTop: 8 } },
            h('button', { type: 'button', style: S.button, onClick: add, disabled: capabilities === null && model.reasoningMappings === undefined }, t('reasoning.add')),
            model.reasoningMappings === undefined ? null :
              h('button', { type: 'button', style: S.button, onClick: () => update({ reasoningMappings: undefined }) }, t('reasoning.auto'))),
          selected === undefined ? h('p', { style: S.hint }, t(capabilities === null ? 'common.loading' : 'reasoning.empty'))
            : h(React.Fragment, null,
              unavailable ? h('p', { style: { ...S.hint, marginTop: 8 } }, t('reasoning.unavailable')) : null,
              h('div', { style: { ...S.row, marginTop: 8 } },
                h(Field, { label: t('reasoning.alias'), row: true }, h(Select, {
                  value: selected.id, onChange: setSelectedId, options: rows.map(row => ({ value: row.id, label: row.name })),
                })),
                h(Field, { label: t('reasoning.name'), row: true }, h(TextInput, {
                  value: selected.name, onChange: name => updateRow({ name }),
                }))),
              h('div', { style: { ...S.row, marginTop: 5 } },
                h('button', { type: 'button', style: S.button, disabled: rows.indexOf(selected) === 0, onClick: () => move(-1) }, t('reasoning.up')),
                h('button', { type: 'button', style: S.button, disabled: rows.indexOf(selected) === rows.length - 1, onClick: () => move(1) }, t('reasoning.down')),
                h('button', { type: 'button', style: S.button, onClick: () => edit(items => items.filter(row => row.id !== selected.id)) }, t('common.delete'))),
              h('div', { style: { ...S.section, marginTop: 10 } }, [...routes].map(([key, { lane, source }]) => {
                const current = effortFor(lane)
                const label = source.title + ' · ' + source.meta
                if (source.account.kind !== 'native') {
                  return h(Field, { key, label }, h(TextInput, {
                    value: current, placeholder: t('reasoning.manual'), onChange: effort => changeMapping(lane, effort),
                  }))
                }
                const levels = capabilities?.get(key) ?? []
                const options = [{ value: '', label: t(levels.some(level => level.id === selected.id) ? 'reasoning.same' : 'reasoning.unsupported') }]
                for (const level of levels) options.push({ value: level.id, label: level.name })
                if (current && !levels.some(level => level.id === current)) options.push({ value: current, label: current + ' · ' + t('reasoning.stale') })
                return h(Field, { key, label }, h(Select, {
                  value: current, options, disabled: capabilities === null || capabilities.get(key) === null,
                  onChange: effort => changeMapping(lane, effort),
                }), capabilities?.get(key) === null ? h('small', { style: S.hint }, t('reasoning.failed')) : null)
              })))))
    }

    function RelayModelCard(props) {
      const { model, settings, catalog, onPick, onChange, onDelete, onConcurrency, onToggleSource, sessionControls, t } = props
      const update = patch => onChange({ ...model, ...patch })
      const [groupError, setGroupError] = useState('')
      const groups = new Map()
      for (const key of ['lanes', 'accelerators']) {
        for (const [index, route] of model[key].entries()) {
          const tier = routeTier(route, index)
          if (!groups.has(tier)) groups.set(tier, { key, rows: [] })
          groups.get(tier).rows.push({ route, index })
        }
      }
      const tiers = [...groups.keys()].sort((a, b) => a - b)
      const nextTier = (tiers.at(-1) ?? 0) + 1
      const hasAccelerators = model.accelerators.length > 0
      const tierName = tier => t('tier.number') + ' ' + tier
      const add = (text, key, tier, style) => h('button', {
        type: 'button', style, onClick: () => onPick(model.id, key, tier),
      }, t(text))

      const moveRoutes = (from, to, positions, tier) => {
        const selected = new Set(positions)
        const moved = positions.map(index => ({ ...model[from][index], tier }))
        const destination = from === to
          ? model[to].filter((_, index) => !selected.has(index))
          : model[to]
        if (moved.some(route => destination.some(existing => sameRoute(existing, route)))) {
          setGroupError(t('tier.duplicate'))
          return
        }
        setGroupError('')
        if (from === to) {
          update({ [from]: model[from].map((route, index) => selected.has(index) ? { ...route, tier } : route) })
        } else {
          update({
            [from]: model[from].filter((_, index) => !selected.has(index)),
            [to]: [...destination, ...moved],
          })
        }
      }

      const cards = tiers.map(tier => {
        const { key, rows } = groups.get(tier)
        return h('section', { key: tier, className: 'relay-tier', 'data-route-tier': tier },
          h('div', { className: 'relay-tier-head' },
            h('div', { style: S.row },
              h('h4', null, tierName(tier)),
              key === 'accelerators' ? h(Badge, null, t('tier.accelerator')) : null),
            add('tier.addPeer', key, tier, S.button)),
          h('ol', { className: 'relay-route-list' }, rows.map(({ route, index }) => h(RouteRow, {
            key: route.accountId + '/' + route.upstreamModel,
            route, tier, tierOptions: tiers, nextTier, settings, catalog, t, onConcurrency, onToggleSource,
            onTierChange: next => moveRoutes(key, groups.get(next)?.key ?? key, [index], next),
            onRemove: () => {
              setGroupError('')
              update({ [key]: model[key].filter((_, position) => position !== index) })
            },
          }))))
      })

      return h('section', { className: 'relay-card', 'aria-label': model.label },
        h('div', { className: 'relay-model-head' },
          h(Field, { label: t('model.name'), row: true },
            h(TextInput, { value: model.label, onChange: value => update({ label: value }) }))),
        h('section', { className: 'relay-group' },
          h('div', { className: 'relay-section-head' },
            h('h3', null, t('editor.routes')),
            tiers.length === 0 ? null : add('tier.add', 'lanes', nextTier, S.button)),
          groupError === '' ? null : h('p', { className: 'relay-group-error', style: S.hint, role: 'alert' }, groupError),
          tiers.length === 0
            ? h('div', { className: 'relay-placeholder' },
                h('p', null, t('editor.noRoute')),
                add('model.route.add', 'lanes', 1, S.primary))
            : h(React.Fragment, null, h('p', { style: S.hint }, t('editor.orderHint')), cards)),
        tiers.length === 0 ? null : h('section', { className: 'relay-group' },
          h('div', { className: 'relay-section-head' }, h('h3', null, t('editor.acceleration'))),
          h('p', { style: S.hint }, t('tier.chooseAccelerators')),
          h('div', { className: 'relay-group-options', role: 'group', 'aria-label': t('editor.acceleration') },
            tiers.map(tier => {
              const { key, rows } = groups.get(tier)
              return h('label', { key: tier, className: 'relay-group-option' },
                h('input', {
                  type: 'checkbox', checked: key === 'accelerators',
                  onChange: event => moveRoutes(key, event.target.checked ? 'accelerators' : 'lanes', rows.map(row => row.index), tier),
                }),
                tierName(tier))
            }))),
        !hasAccelerators ? null : h('details', { className: 'relay-subsettings' },
          h('summary', { style: S.hint }, t('session.section'),
            (model.prioritySessions?.length ?? 0) > 0
              ? h('span', { className: 'relay-side-meta' }, model.prioritySessions.length + ' ' + t('editor.sessionCount'))
              : null),
          h('div', { className: 'relay-priority-content' }, sessionControls)),
        tiers.length === 0 ? null : h(ReasoningEditor, { model, settings, catalog, update, t }),
        h('details', { className: 'relay-subsettings' },
          h('summary', { style: S.hint }, t('editor.manage')),
          h('div', { style: { ...S.row, marginTop: 10 } },
            h(Toggle, { checked: model.enabled, label: t('common.enabled'), onChange: enabled => update({ enabled }) }),
            h('button', { type: 'button', style: S.danger, onClick: () => onDelete(model.id) }, t('common.delete')))))
    }

    function ManualAccountCard(props) {
      const { account, snapshot, onChange, onDelete, onSecret, onConcurrency, t } = props
      const update = patch => onChange({ ...account, ...patch })
      const credential = snapshot?.credentials?.[account.id]
      const managed = account.credentialMode === 'managed'
      return h('div', { style: S.card },
        h('div', { style: S.row },
          h('input', { type: 'checkbox', checked: account.enabled, onChange: event => update({ enabled: event.target.checked }) }),
          h('div', { style: { ...S.field, flex: '1 1 160px' } },
            h(TextInput, { value: account.label, onChange: value => update({ label: value }) })),
          h(Badge, { tone: credential?.configured ? 'ok' : 'warn' }, credential?.configured ? t('account.secretConfigured') : t('account.secretMissing')),
          h('button', { type: 'button', style: S.danger, onClick: () => onDelete(account.id) }, t('common.delete'))),
        h('div', { style: S.row },
          h(Field, { label: t('account.baseURL'), row: true },
            h(TextInput, { value: account.baseURL, onChange: value => update({ baseURL: value }) })),
          h(Field, { label: t('account.protocol'), narrow: true },
            h(Select, {
              value: account.protocol,
              onChange: value => update({ protocol: value }),
              options: [{ value: 'openai-chat', label: 'Chat Completions' }, { value: 'opencode-go', label: 'OpenCode Go' }],
            })),
          h(Field, { label: t('account.credentialMode'), narrow: true },
            h(Select, {
              value: managed ? 'managed' : 'external',
              onChange: value => update({ credentialMode: value, credentialRef: value === 'managed' ? '' : account.credentialRef }),
              options: [{ value: 'managed', label: t('account.managed') }, { value: 'external', label: t('account.external') }],
            })),
          !managed
            ? h(Field, { label: t('account.credentialRef'), row: true },
                h(TextInput, { value: account.credentialRef, onChange: value => update({ credentialRef: value.trim() }) }))
            : null,
          h('button', {
            type: 'button', style: S.button, onClick: () => onConcurrency(account),
          }, concurrencyLabel(account.concurrency))),
        managed
          ? h('div', { style: S.row },
              h('button', { type: 'button', style: S.button, onClick: () => onSecret(account.id) }, t('account.setSecret')),
              h('button', { type: 'button', style: S.button, disabled: !credential?.configured, onClick: () => onSecret(account.id, true) }, t('account.clearSecret')))
          : null)
    }

    function SecretDialog(props) {
      const { state, onClose, onSaved, t } = props
      const [value, setValue] = useState('')
      const [error, setError] = useState('')
      const [busy, setBusy] = useState(false)
      if (state === null) return null
      const submit = async () => {
        setBusy(true)
        try {
          if (state.remove === true) await api('secret/delete', { accountId: state.accountId })
          else await api('secret', { accountId: state.accountId, value })
          onSaved()
        } catch (failure) {
          setError(errorText(failure))
        } finally {
          setBusy(false)
        }
      }
      return h('div', { style: S.modalLayer, onMouseDown: event => { if (event.target === event.currentTarget) onClose() } },
        h('div', { style: S.modal, role: 'dialog', 'aria-modal': 'true' },
          h('h3', { style: { margin: 0, fontSize: 15 } }, t('secret.title')),
          h('p', { style: S.hint }, t('secret.hint')),
          state.remove === true ? null : h('input', {
            type: 'password', value, autoFocus: true, placeholder: t('secret.value'),
            onChange: event => setValue(event.target.value), style: S.input,
          }),
          error === '' ? null : h('div', { style: { ...S.hint, color: 'var(--dsw-alias-state-error-primary)' } }, error),
          h('div', { style: { ...S.row, justifyContent: 'flex-end' } },
            h('button', { type: 'button', style: S.button, onClick: onClose }, t('common.cancel')),
            h('button', { type: 'button', style: S.primary, disabled: busy, onClick: submit },
              state.remove === true ? t('common.delete') : t('secret.save')))))
    }

    function ConcurrencyDialog(props) {
      const { state, onClose, onApply, t } = props
      const [value, setValue] = useState(state?.value ?? 1)
      const [unlimited, setUnlimited] = useState(state?.value === null)
      if (state === null) return null
      return h('div', { style: S.modalLayer, onMouseDown: event => { if (event.target === event.currentTarget) onClose() } },
        h('div', { style: S.modal, role: 'dialog', 'aria-modal': 'true' },
          h('h3', { style: { margin: 0, fontSize: 15 } }, t('concurrency.title')),
          h('p', { style: S.hint }, `${state.label} · ${t('concurrency.hint')}`),
          h(Toggle, { label: t('concurrency.unlimited'), checked: unlimited, onChange: setUnlimited }),
          unlimited
            ? h('p', { style: S.hint }, t('concurrency.upstreamLimit'))
            : h(Field, { label: t('concurrency.value') },
                h(NumberInput, { value, min: 1, max: 64, onChange: setValue })),
          h('div', { style: { ...S.row, justifyContent: 'flex-end' } },
            h('button', { type: 'button', style: S.button, onClick: onClose }, t('common.cancel')),
            h('button', { type: 'button', style: S.primary, onClick: () => onApply(unlimited ? null : value) }, t('common.save')))))
    }

    function secondsLabel(seconds) {
      if (seconds === 0) return t('editor.protectOff')
      const minutes = Math.floor(seconds / 60)
      const remaining = seconds % 60
      return [
        minutes > 0 ? minutes + ' ' + t('global.minutes') : '',
        remaining > 0 ? remaining + ' ' + t('global.seconds') : '',
      ].filter(Boolean).join(' ')
    }

    function Panel({ sessionList }) {
      const [snapshot, setSnapshot] = useState(null)
      const [draft, setDraft] = useState(null)
      const [selectedId, setSelectedId] = useState(null)
      const [catalog, setCatalog] = useState(null)
      const [catalogError, setCatalogError] = useState('')
      const [catalogLoading, setCatalogLoading] = useState(true)
      const [dirty, setDirty] = useState(false)
      const [loadError, setLoadError] = useState('')
      const [formError, setFormError] = useState('')
      const [notice, setNotice] = useState('')
      const [stoppingRecovery, setStoppingRecovery] = useState(null)
      const [saving, setSaving] = useState(false)
      const [picker, setPicker] = useState(null)
      const [secret, setSecret] = useState(null)
      const [concurrency, setConcurrency] = useState(null)
      const [sessionInput, setSessionInput] = useState('')
      const [sessionSearch, setSessionSearch] = useState('')
      const [visibleTraces, setVisibleTraces] = useState(5)
      const [visibleSwitches, setVisibleSwitches] = useState(5)
      const sessionListRef = useRef(null)
      const dirtyRef = useRef(false)
      const aliveRef = useRef(true)
      const draftVersion = useRef(0)
      const stateRequest = useRef(0)
      const savingRef = useRef(false)

      const loadCatalog = useCallback(async () => {
        setCatalogLoading(true)
        try {
          const next = await api('catalog')
          if (!aliveRef.current) return
          setCatalog(next)
          setCatalogError('')
        } catch (error) {
          if (aliveRef.current) setCatalogError(errorText(error))
        } finally {
          if (aliveRef.current) setCatalogLoading(false)
        }
      }, [])

      const refresh = useCallback(async () => {
        if (savingRef.current) return
        const request = ++stateRequest.current
        try {
          const next = await api('state')
          if (!aliveRef.current || request !== stateRequest.current) return
          setSnapshot(next)
          setLoadError('')
          if (!dirtyRef.current) setDraft(makeDraft(next.settings))
        } catch (error) {
          if (aliveRef.current && request === stateRequest.current) setLoadError(errorText(error))
        }
      }, [])

      useEffect(() => {
        aliveRef.current = true
        void refresh()
        void loadCatalog()
        const timer = setInterval(() => { void refresh() }, 5000)
        return () => {
          aliveRef.current = false
          stateRequest.current += 1
          clearInterval(timer)
        }
      }, [refresh, loadCatalog])

      const edit = useCallback(updater => {
        draftVersion.current += 1
        dirtyRef.current = true
        setDirty(true)
        setNotice('')
        setDraft(previous => {
          if (previous === null) return previous
          const next = clone(previous)
          updater(next)
          return next
        })
      }, [])

      const save = async () => {
        if (draft === null || savingRef.current) return
        savingRef.current = true
        stateRequest.current += 1
        const version = draftVersion.current
        setSaving(true)
        setFormError('')
        try {
          const next = await api('settings', { settings: draft })
          if (!aliveRef.current) return
          setSnapshot(next)
          if (version === draftVersion.current) {
            setDraft(makeDraft(next.settings))
            dirtyRef.current = false
            setDirty(false)
            setNotice(t('common.saved'))
          }
        } catch (error) {
          if (aliveRef.current) setFormError(errorText(error))
        } finally {
          savingRef.current = false
          if (aliveRef.current) setSaving(false)
        }
      }

      const addModel = (openPicker = false) => {
        if (draft === null) return
        let index = draft.models.length + 1
        while (draft.models.some(model => model.id === 'relay-' + index)) index += 1
        const id = 'relay-' + index
        edit(next => {
          next.models.push({
            id, label: t('editor.models') + ' ' + index, enabled: true,
            prioritySessions: [], lanes: [], accelerators: [],
          })
        })
        setSelectedId(id)
        if (openPicker) setPicker({ modelId: id, key: 'lanes', tier: 1 })
      }

      const deleteModel = id => {
        if (!window.confirm(t('model.delete.confirm'))) return
        edit(next => { next.models = next.models.filter(model => model.id !== id) })
      }

      const appendRoute = (accountId, modelId, createAccount) => {
        if (picker === null) return
        edit(next => {
          const target = next.models.find(model => model.id === picker.modelId)
          if (target === undefined) return
          if (createAccount && !next.accounts.some(account => account.id === accountId)) next.accounts.push(createAccount)
          const list = target[picker.key]
          const route = { accountId, upstreamModel: modelId, tier: picker.tier }
          if (!list.some(existing => sameRoute(existing, route))) list.push(route)
        })
        setPicker(null)
      }

      const pickSource = (provider, model) => {
        const id = 'native:' + provider.id
        appendRoute(id, model.id, {
          id, label: provider.name, enabled: true, kind: 'native', provider: provider.id, concurrency: 1,
        })
      }

      const addManual = () => edit(next => {
        let index = next.accounts.filter(account => account.kind !== 'native').length + 1
        while (next.accounts.some(account => account.id === 'manual-' + index)) index += 1
        next.accounts.push({
          id: 'manual-' + index, label: t('account.manual') + ' ' + index, enabled: false, kind: 'manual',
          protocol: 'openai-chat', baseURL: '', credentialMode: 'managed', credentialRef: '', concurrency: 1,
        })
      })

      const deleteManual = id => {
        if (!window.confirm(t('account.delete.confirm'))) return
        edit(next => {
          next.accounts = next.accounts.filter(account => account.id !== id)
          for (const model of next.models) {
            model.lanes = model.lanes.filter(lane => lane.accountId !== id)
            model.accelerators = model.accelerators.filter(lane => lane.accountId !== id)
          }
        })
      }

      const applyConcurrency = value => {
        if (concurrency === null) return
        edit(next => {
          const account = next.accounts.find(entry => entry.id === concurrency.accountId)
          if (account !== undefined) {
            account.concurrency = value === null ? null : Math.min(64, Math.max(1, Math.round(Number(value) || 1)))
          }
        })
        setConcurrency(null)
      }

      const changeSessionPriority = (modelId, sessionId, marked) => {
        edit(next => {
          const model = next.models.find(item => item.id === modelId)
          if (model === undefined) return
          const priority = new Set(model.prioritySessions ?? [])
          if (marked) priority.add(sessionId)
          else priority.delete(sessionId)
          model.prioritySessions = [...priority]
        })
        if (marked) requestAnimationFrame(() => sessionListRef.current?.scrollTo({ top: 0 }))
      }

      const moveSessionPriority = (modelId, sessionId, offset) => {
        edit(next => {
          const order = next.models.find(item => item.id === modelId)?.prioritySessions
          if (order === undefined) return
          const from = order.indexOf(sessionId)
          const to = from + offset
          if (from < 0 || to < 0 || to >= order.length) return
          order[from] = order[to]
          order[to] = sessionId
        })
      }

      const markSession = event => {
        event.preventDefault()
        const id = sessionInput.trim()
        if (id === '' || selected === undefined) return
        changeSessionPriority(selected.id, id, true)
        setSessionInput('')
      }

      const pageHead = h('header', { className: 'relay-page-head' },
        h('div', null,
          h('h1', null, t('panel.title')),
          h('p', null, t('panel.subtitle'))),
        draft === null ? null : h('div', { className: 'relay-header-actions' },
          h('span', { role: 'status' }, dirty ? t('dirty') : notice),
          h('button', {
            type: 'button', style: S.button, disabled: saving,
            onClick: () => { void refresh(); void loadCatalog() },
          }, t('common.refresh')),
          h('button', {
            type: 'button', style: S.primary, disabled: !dirty || saving,
            onClick: save,
          }, saving ? t('common.saving') : t('common.save'))))
      const root = children => h('div', { className: 'relay-panel', style: S.root },
        h('style', null, PANEL_STYLE),
        h('div', { style: S.body }, h('div', { className: 'relay-shell' }, pageHead, children)))

      if (draft === null) {
        return root(loadError === ''
          ? h('div', { className: 'relay-card', role: 'status' }, t('common.loading'))
          : h('div', { className: 'relay-card', role: 'alert' },
              h('p', { style: S.hint }, t('error.load') + ' · ' + loadError),
              h('button', { type: 'button', style: S.button, onClick: refresh }, t('common.retry'))))
      }

      const accounts = draft.accounts
      const models = draft.models
      const selected = models.find(model => model.id === selectedId) ?? models[0]
      const priority = new Map((selected?.prioritySessions ?? []).map((id, index) => [id, index]))
      const loadingSessions = sessionList.phase === 'pending'
      const sessions = []
      const seen = new Set()
      const nativeSessionTitle = (id, session) => {
        const title = session.title?.trim()
        const fallback = session.blank || session.displayTitle === id ? '' : session.displayTitle?.trim()
        return title || fallback || t('session.untitled')
      }
      const requestTitle = id => !id ? t('runtime.anonymous')
        : sessionList.byId[id] === undefined ? t('session.unavailable') : nativeSessionTitle(id, sessionList.byId[id])
      for (const id of sessionList.ids) {
        const session = sessionList.byId[id]
        if (session.origin === 'subagent' || session.origin === 'side') continue
        seen.add(id)
        sessions.push({ id, title: nativeSessionTitle(id, session), updatedAt: session.updatedAt })
      }
      for (const id of priority.keys()) {
        if (!loadingSessions && !seen.has(id)) sessions.push({ id, title: t('session.unavailable'), updatedAt: 0, missing: true })
      }
      sessions.sort((a, b) =>
        (priority.get(a.id) ?? priority.size) - (priority.get(b.id) ?? priority.size) || b.updatedAt - a.updatedAt)
      const sessionFilter = sessionSearch.trim().toLocaleLowerCase()
      const matchingSessions = sessions.filter(session => session.title.toLocaleLowerCase().includes(sessionFilter))
      const runtime = snapshot?.status
      const recent = runtime?.recent ?? []
      const failureHistory = snapshot?.failureHistory ?? []
      const routeHistory = snapshot?.routeHistory
      const traces = new Map()
      for (const row of failureHistory) {
        if (!traces.has(row.traceId)) traces.set(row.traceId, [])
        traces.get(row.traceId).unshift(row)
      }
      const today = new Date().toDateString()
      const shortTime = at => {
        const date = new Date(at)
        const format = date.toDateString() === today
          ? { hour: '2-digit', minute: '2-digit' }
          : { month: 'numeric', day: 'numeric' }
        return date.toLocaleString(undefined, format)
      }
      const failureRows = [...traces.values()].slice(0, visibleTraces).map(rows => {
        const first = rows[0]
        const last = rows.at(-1)
        const issue = rows.findLast(row => row.status >= 400 || row.code !== undefined)
        const issueLabel = issue === undefined ? ''
          : issue.statusSource === 'hint' ? t('failure.httpHint') + ' ' + issue.status
          : issue.status === 429 ? '429 ' + t('failure.limited')
          : issue.status >= 400 ? 'HTTP ' + issue.status
          : t('failure.' + ({
            STREAM_CLOSED: 'streamClosed', TRANSPORT: 'transport', TIMEOUT: 'timeout', RATE_LIMIT: 'limited',
            CONNECTION_CLOSED: 'transport', ECONNRESET: 'transport', ENOTFOUND: 'transport',
            EAI_AGAIN: 'transport', ECONNREFUSED: 'transport', ETIMEDOUT: 'timeout', UND_ERR_CONNECT_TIMEOUT: 'timeout',
            ENETUNREACH: 'transport', EHOSTUNREACH: 'transport',
          }[issue.detailCode ?? issue.upstreamCode ?? issue.code] ?? 'error'))
        const outcome = t('failure.' + ({
          retry_regular: 'runningRetry', retry_fast: 'runningRetry', try_next: 'routeNext', recovered: 'done',
          completed: 'completed', cancelled: 'cancelled', queue_closed: 'queue_closed',
        }[last.decision] ?? 'stopped'))
        return h('li', { key: first.traceId },
          h('details', { className: 'relay-history-entry' },
            h('summary', null,
              h('strong', null, requestTitle(first.sessionId)),
              h('time', { dateTime: new Date(last.at).toISOString(), title: new Date(last.at).toLocaleString() }, shortTime(last.at)),
              h('span', { className: 'relay-history-meta' },
                h('span', null, issue?.accountLabel ?? last.accountLabel ?? first.accountLabel),
                issueLabel === '' ? null : h('span', null, issueLabel),
                h('span', { className: 'relay-history-result', 'data-result': last.decision }, outcome))),
            h('ol', { className: 'relay-history-attempts' }, rows.map((row, index) => {
              const phase = row.phase ? t('failure.' + row.phase) : ''
              const capacity = row.capacity
              const inFlight = capacity === undefined ? '' : capacity.limit === null
                ? t('failure.capacity').replace('{count}', capacity.active)
                : t('failure.capacity').replace('{count}', capacity.active + '/' + capacity.limit)
              const reserved = capacity?.protected > 0
                ? t('failure.protected').replace('{count}', capacity.protected) : ''
              const http = row.status !== undefined
                ? (row.statusSource === 'hint' ? t('failure.httpHint') + ' · HTTP ' : 'HTTP ') + row.status
                : row.code === undefined || row.phase === 'prepare' ? '' : t('failure.httpUnknown')
              const billing = row.billing ?? (
                row.submission === undefined ? undefined
                  : row.submission === 'not_sent' ? 'not_sent' : 'unverified'
              )
              const detail = [
                phase,
                http,
                row.detailCode === 'STREAM_CLOSED' ? t('failure.streamClosed') : '',
                row.submission ? t('failure.submission_' + row.submission) : '',
                billing ? t('failure.billing_' + billing) : '',
                row.upstreamCode ?? row.code,
                row.routeCode,
              ].filter(Boolean).join(' · ')
              const date = new Date(row.at)
              const provider = catalog?.providers?.find(entry => entry.name === row.accountLabel)
              const modelName = provider?.models?.find(entry => entry.id === row.upstreamModel)?.name ?? row.upstreamModel
              return h('li', { key: index },
                h('div', { className: 'relay-history-attempt-head' },
                  h('strong', null, row.attempt === undefined
                    ? t('failure.queue')
                    : t('failure.attempt').replace('{count}', row.attempt)),
                  h('time', { dateTime: date.toISOString(), title: date.toLocaleString() }, date.toLocaleTimeString())),
                h('div', { className: 'relay-history-detail' }, [row.accountLabel, modelName].filter(Boolean).join(' · ')),
                h('div', null, t('failure.' + row.decision)),
                detail === '' ? null : h('div', { className: 'relay-history-detail' }, detail),
                capacity === undefined ? null : h('div', { className: 'relay-history-detail' },
                  [inFlight, reserved, capacity.recoveryTrial ? t('failure.recoveryTrial') : ''].filter(Boolean).join(' · ')))
            }))))
      })
      const routeChanges = routeHistory?.slice(0, visibleSwitches).map(row => {
        const date = new Date(row.at)
        const routeName = source => row.from.accountId === row.accountId
          ? source.upstreamModel : source.accountLabel
        return h('li', { key: row.traceId + '-' + row.attempt, className: 'relay-history-switch' },
          h('div', { className: 'relay-history-attempt-head' },
            h('strong', null, requestTitle(row.sessionId)),
            h('time', { dateTime: date.toISOString(), title: date.toLocaleString() }, shortTime(row.at))),
          h('div', null, [routeName(row.from), routeName(row)].join(' → ')),
          h('div', { className: 'relay-history-detail' },
            [row.reason ? t('history.' + row.reason) : '', t('history.switchCount').replace('{count}', row.switchCount),
              t('history.trackedSince').replace('{time}', shortTime(row.trackedSince))].filter(Boolean).join(' · ')))
      })
      const recoveryAccounts = (runtime?.accounts ?? []).filter(account =>
        account.enabled && (account.baseRetryWaiting || account.baseRetrySkipped || account.baseRetryExhausted))
      const stopRecoveryWait = async accountId => {
        setStoppingRecovery(accountId)
        try {
          await api('recovery/skip-wait', { accountId })
          await refresh()
        } catch (error) {
          setFormError(errorText(error))
        } finally {
          setStoppingRecovery(null)
        }
      }
      const activeRequests = runtime?.activeRequests ?? []
      const waitingRequests = runtime?.waitingRequests ?? []
      const queueOutcomes = runtime?.queueOutcomes ?? []
      const runningSessions = runtime?.runningSessions ?? []
      const stages = new Map(runningSessions.map(row => [row.sessionId, row.requestStage]))
      const requestedSessions = new Set([...activeRequests, ...waitingRequests].map(row => row.sessionId))
      const otherRunning = runningSessions.filter(row => !requestedSessions.has(row.sessionId))
      const recentCompletions = runtime?.completedRequests ?? []
      const reportedSessions = new Set([...requestedSessions, ...runningSessions.map(row => row.sessionId)])
      // DSH may report a new turn before the next poll of the relay API.
      for (const { sessionId } of recentCompletions) {
        if (reportedSessions.has(sessionId) || sessionList.byId[sessionId]?.running !== true) continue
        reportedSessions.add(sessionId)
        otherRunning.push({ sessionId, requestStage: 'nativeRunning' })
      }
      const isHostRequest = row => row.requestStage === 'request' || row.requestStage === 'reasoning'
      const modelRequestCount = activeRequests.length + otherRunning.filter(isHostRequest).length
      const runningCount = new Set([...activeRequests, ...waitingRequests, ...otherRunning]
        .map(row => row.sessionId).filter(Boolean)).size
      const completedRequests = recentCompletions.filter(row => !reportedSessions.has(row.sessionId))
      const hasProtection = completedRequests.some(row => row.protectedUntil > runtime.generatedAt)
      const runtimeRow = (request, state) => {
        const provider = catalog?.providers?.find(entry => entry.id === request.provider)
        const actualModel = provider?.models?.find(entry => entry.id === request.upstreamModel)
        const swapSession = sessionList.byId[request.swapSessionId]
        const waitingLabel = request.swapSessionId === undefined
          ? [t(request.waitingForBaseRecovery ? 'runtime.waitingRecovery'
            : request.waitingForFastCapacity ? 'runtime.waitingFast' : 'runtime.waiting'),
            request.recoverySourceLabel ?? request.waitingSourceLabel].filter(Boolean).join(' · ')
          : [t('runtime.waitingSwap'), swapSession === undefined ? '' : nativeSessionTitle(request.swapSessionId, swapSession)]
            .filter(Boolean).join(' · ')
        const route = [provider?.name ?? request.accountLabel, actualModel?.name ?? request.upstreamModel].join(' · ')
        const hostStage = request.requestStage
        const subtitle = state === 'host' ? t('runtime.' + ({
          between: 'between',
          request: 'hostRequest',
          reasoning: 'hostReasoning',
          nativeRunning: 'nativeRunning',
        }[hostStage] ?? 'unknown'))
          : state === 'waiting' ? waitingLabel
            : state === 'request' && stages.get(request.sessionId) === 'reasoning'
              ? [t('runtime.reasoning'), route].join(' · ') : route
        const protectedSeconds = state === 'completed' && Number.isFinite(request.protectedUntil)
          ? Math.ceil((request.protectedUntil - runtime.generatedAt) / 1000) : 0
        const queueInfo = state !== 'waiting' || request.submission !== 'not_sent' ? ''
          : [request.reloadStage === 'resumed' ? t('runtime.queueResumed')
            : request.reloadStage === 'awaiting_reload' ? t('runtime.queueHandoff') : '',
            t('failure.submission_not_sent')].filter(Boolean).join(' · ')
        return h('li', {
          key: request.id ?? request.sessionId, className: 'relay-runtime-row',
          'data-running': state === 'request' || state === 'host' && isHostRequest(request),
        },
          h('div', { className: 'relay-runtime-title' },
            h('strong', null, requestTitle(request.sessionId)),
            protectedSeconds <= 0 ? null : h('span', { className: 'relay-runtime-protected' },
              [t('runtime.protected'), request.protectionSourceLabel, secondsLabel(protectedSeconds)]
                .filter(Boolean).join(' · '))),
          h('span', null, subtitle),
          queueInfo === '' ? null : h('span', null, queueInfo))
      }
      const manualAccounts = accounts.filter(account => account.kind !== 'native')
      const usedNative = accounts.filter(account => account.kind === 'native')
      const seconds = Math.round((draft.switchBackMs ?? 300000) / 1000)
      const openConcurrency = account => setConcurrency({
        accountId: account.id, value: account.concurrency, label: account.label,
      })
      const rightCard = (title, meta, children) => h('details', null,
        h('summary', null, title, meta === '' ? null : h('span', { className: 'relay-side-meta' }, meta)),
        h('div', { className: 'relay-details-body' }, children))

      const sessionControls = h(React.Fragment, null,
        h('p', { style: S.hint }, t('session.hint')),
        sessions.length === 0 ? h('p', { style: S.hint }, t(loadingSessions ? 'common.loading' : 'session.empty')) : h('input', {
          type: 'search', value: sessionSearch, placeholder: t('session.search'), 'aria-label': t('session.search'),
          onChange: event => setSessionSearch(event.target.value), style: { ...S.input, marginTop: 8 },
        }),
        matchingSessions.length === 0
          ? sessionFilter === '' || sessions.length === 0 ? null : h('p', { style: S.hint }, t('session.noMatch'))
          : h('div', { className: 'relay-session-list', ref: sessionListRef }, matchingSessions.map(session => {
              const rank = priority.get(session.id)
              const marked = rank !== undefined
              const move = (offset, label, symbol) => h('button', {
                type: 'button', style: S.button, className: 'relay-session-move',
                disabled: offset < 0 ? rank === 0 : rank === priority.size - 1,
                'aria-label': label + ' · ' + session.title, title: label,
                onClick: () => moveSessionPriority(selected.id, session.id, offset),
              }, symbol)
              return h('div', {
                key: session.id, className: 'relay-session-row', 'data-priority': marked,
              },
                h('span', { className: 'relay-session-label' },
                  marked ? h('span', { className: 'relay-session-rank' }, rank + 1) : null,
                  h('span', { title: session.missing ? session.id : session.title, className: 'relay-session-title' }, session.title)),
                h('div', { className: 'relay-session-actions' },
                  marked ? move(-1, t('session.up'), '↑') : null,
                  marked ? move(1, t('session.down'), '↓') : null,
                  h('button', {
                    type: 'button', style: S.button, 'aria-pressed': marked,
                    onClick: () => changeSessionPriority(selected.id, session.id, !marked),
                  }, marked ? t('session.unmark') : t('session.mark'))))
            })),
        h('details', { className: 'relay-subsettings' },
          h('summary', { style: S.hint }, t('session.byId')),
          h('form', { className: 'relay-actions', onSubmit: markSession },
            h('input', {
              type: 'text', value: sessionInput, placeholder: t('session.input'), 'aria-label': t('session.input'),
              onChange: event => setSessionInput(event.target.value), style: { ...S.input, flex: '1 1 115px' }, spellCheck: false,
            }),
            h('button', { type: 'submit', style: S.button, disabled: sessionInput.trim() === '' }, t('session.add')))))

      const editor = h('main', { className: 'relay-main', 'aria-label': t('editor.models') },
        h('div', { className: 'relay-section-head' },
          h('h2', null, t('editor.models')),
          selected === undefined ? null : h('button', {
            type: 'button', style: S.button, onClick: () => addModel(),
          }, t('model.add'))),
        selected === undefined
          ? h('div', { className: 'relay-card relay-placeholder' },
              h('p', null, t('empty.hint')),
              h('button', { type: 'button', style: S.primary, onClick: () => addModel(true) }, t('empty.action')))
          : h(React.Fragment, null,
              models.length < 2 ? null : h('div', { className: 'relay-model-list', role: 'group', 'aria-label': t('editor.models') },
                models.map(model => h('button', {
                  key: model.id, type: 'button', className: 'relay-model-tab',
                  'aria-pressed': model.id === selected.id, onClick: () => { setSelectedId(model.id); setSessionInput(''); setSessionSearch('') },
                }, model.label))),
              h(RelayModelCard, {
                key: selected.id, model: selected, settings: draft, catalog, t, sessionControls,
                onChange: next => edit(state => {
                  const index = state.models.findIndex(item => item.id === next.id)
                  if (index >= 0) state.models[index] = next
                }),
                onDelete: deleteModel,
                onPick: (modelId, key, tier) => setPicker({ modelId, key, tier }),
                onConcurrency: openConcurrency,
                onToggleSource: accountId => edit(state => {
                  const account = state.accounts.find(entry => entry.id === accountId)
                  if (account !== undefined) account.enabled = !account.enabled
                }),
              })))

      const sourceControls = h(React.Fragment, null,
        usedNative.length === 0 ? null : h('p', { style: S.hint }, t('account.hint')),
        usedNative.map(account => h('div', { key: account.id, className: 'relay-session-row' },
          h('span', null, account.label),
          h('button', { type: 'button', style: S.button, onClick: () => openConcurrency(account) },
            concurrencyLabel(account.concurrency)))),
        manualAccounts.map(account => h(ManualAccountCard, {
          key: account.id, account, snapshot, t,
          onChange: next => edit(state => {
            const index = state.accounts.findIndex(item => item.id === next.id)
            if (index >= 0) state.accounts[index] = next
          }),
          onDelete: deleteManual,
          onConcurrency: openConcurrency,
          onSecret: (accountId, remove) => setSecret({ accountId, remove }),
        })),
        h('button', { type: 'button', style: S.button, onClick: addManual }, t('account.addManual')))

      const sidebar = h('aside', { className: 'relay-side' },
        h('section', { className: 'relay-card' },
          h('div', { className: 'relay-section-head' },
            h('h2', null, t('global.switchBack')),
            h('span', { style: S.hint }, secondsLabel(seconds))),
          h('div', { className: 'relay-protection-input', style: { marginTop: 10 } },
            h(NumberInput, {
              value: seconds, min: 0, max: 600,
              ariaLabel: t('global.switchBack') + ' (' + t('global.seconds') + ')',
              onChange: value => edit(state => { state.switchBackMs = Math.max(0, value) * 1000 }),
            }),
            h('span', { 'aria-hidden': 'true' }, t('global.seconds'))),
          h('p', { style: { ...S.hint, marginTop: 7 } }, t('global.switchBack.hint'))),
        rightCard(t('global.retry'), '', h(React.Fragment, null,
          h(Field, { label: t('global.retryInterval') },
            h('div', { className: 'relay-protection-input' },
              h(NumberInput, {
                value: Math.round((draft.baseRetryIntervalMs ?? 30000) / 1000), min: 1, max: 600,
                ariaLabel: t('global.retryInterval') + ' (' + t('global.seconds') + ')',
                onChange: value => edit(state => { state.baseRetryIntervalMs = Math.max(1, value) * 1000 }),
              }),
              h('span', { 'aria-hidden': 'true' }, t('global.seconds')))),
          h(Field, { label: t('global.retryAttempts') },
            h('div', { className: 'relay-protection-input' },
              h(NumberInput, {
                value: draft.baseRetryAttempts ?? 10, min: 0, max: 100, ariaLabel: t('global.retryAttempts'),
                onChange: value => edit(state => { state.baseRetryAttempts = Math.max(0, value) }),
              }))),
          h(Field, { label: t('global.reachabilityInterval') },
            h('div', { className: 'relay-protection-input' },
              h(NumberInput, {
                value: Math.round((draft.baseReachabilityIntervalMs ?? 60000) / 1000), min: 1, max: 3600,
                ariaLabel: t('global.reachabilityInterval') + ' (' + t('global.seconds') + ')',
                onChange: value => edit(state => { state.baseReachabilityIntervalMs = Math.max(1, value) * 1000 }),
              }),
              h('span', { 'aria-hidden': 'true' }, t('global.seconds')))),
          h('p', { style: S.hint }, t('global.retryHint')))),
        rightCard(t('global.transportRetry'), '', h(React.Fragment, null,
          h(Field, { label: t('global.retryInterval') },
            h('div', { className: 'relay-protection-input' },
              h(NumberInput, {
                value: Math.round((draft.transportRetryIntervalMs ?? 10000) / 1000), min: 1, max: 600,
                ariaLabel: t('global.transportRetry') + ' ' + t('global.retryInterval') + ' (' + t('global.seconds') + ')',
                onChange: value => edit(state => { state.transportRetryIntervalMs = Math.max(1, value) * 1000 }),
              }),
              h('span', { 'aria-hidden': 'true' }, t('global.seconds')))),
          h(Field, { label: t('global.retryAttempts') },
            h('div', { className: 'relay-protection-input' },
              h(NumberInput, {
                value: draft.transportRetryAttempts ?? 0, min: 0, max: 100,
                ariaLabel: t('global.transportRetry') + ' ' + t('global.retryAttempts'),
                onChange: value => edit(state => { state.transportRetryAttempts = Math.max(0, value) }),
              }))),
          h('p', { style: S.hint }, t('global.transportRetryHint')))),
        rightCard(t('runtime.section'), runtime === undefined ? ''
          : [runningCount + ' ' + t('runtime.sessions'), modelRequestCount + ' ' + t('runtime.requests'),
            runtime.totals.queued + ' ' + t('editor.awaiting')].join(' · '),
          h(React.Fragment, null,
            recoveryAccounts.map(account => {
              const state = account.baseRetryWaiting ? 'waitingRecovery'
                : account.baseRetrySkipped ? 'recoverySkipped' : 'retriesExhausted'
              const check = account.reachability?.state
              const background = check === 'reachable' || check === 'unreachable' ? check
                : check === 'unavailable' ? 'reachabilityUnavailable' : 'backgroundRecovery'
              return h('div', { key: account.id, className: 'relay-session-row' },
                h('span', null, [account.label, t('global.' + state),
                  account.baseRetryWaiting ? '' : t('global.' + background)].filter(Boolean).join(' · ')),
                !account.baseRetryWaiting ? null : h('button', {
                  type: 'button', style: S.button, disabled: stoppingRecovery !== null,
                  onClick: () => { void stopRecoveryWait(account.id) },
                }, t('global.stopWaiting')))
            }),
            activeRequests.length + waitingRequests.length + otherRunning.length > 0
              ? h('ul', { className: 'relay-runtime-list', 'aria-label': t('runtime.section') },
                ...activeRequests.map(row => runtimeRow(row, 'request')),
                ...waitingRequests.map(row => runtimeRow(row, 'waiting')),
                ...otherRunning.map(row => runtimeRow(row, 'host')))
              : h('p', { style: S.hint }, t('runtime.none')),
            completedRequests.length === 0 ? null : h(React.Fragment, null,
              h('h3', { style: S.hint }, t('runtime.completed')),
              hasProtection ? null : h('p', { style: S.hint }, t('runtime.noProtection')),
              h('ul', { className: 'relay-runtime-list', 'aria-label': t('runtime.completed') },
                completedRequests.map(row => runtimeRow(row, 'completed')))),
            queueOutcomes.length === 0 ? null : h('details', { className: 'relay-history' },
              h('summary', null, t('runtime.queueOutcomes')),
              h('ul', { className: 'relay-history-list', 'aria-label': t('runtime.queueOutcomes') }, queueOutcomes.map(row =>
                h('li', { key: row.id, className: 'relay-history-switch' },
                  h('div', { className: 'relay-history-attempt-head' },
                    h('strong', null, requestTitle(row.sessionId)),
                    h('time', { dateTime: new Date(row.at).toISOString() }, shortTime(row.at))),
                  h('div', { className: 'relay-history-detail' },
                    [
                      t('runtime.queue_' + row.outcome),
                      t('failure.submission_not_sent'),
                      t('failure.billing_not_sent'),
                    ].join(' · ')))))),
            failureRows.length === 0 ? null : h('details', { className: 'relay-history' },
              h('summary', null, t('failure.history')),
              h('ul', { className: 'relay-history-list', 'aria-label': t('failure.history') }, failureRows),
              visibleTraces >= traces.size ? null : h('button', {
                type: 'button', className: 'relay-history-more', style: S.button,
                onClick: () => setVisibleTraces(count => count + 5),
              }, t('failure.more'))),
            routeHistory === undefined ? null : h('details', { className: 'relay-history' },
              h('summary', null, t('history.switches')),
              routeChanges.length === 0 ? h('p', { style: S.hint }, t('history.noSwitch'))
                : h('ul', { className: 'relay-history-list', 'aria-label': t('history.switches') }, routeChanges),
              visibleSwitches >= routeHistory.length ? null : h('button', {
                type: 'button', className: 'relay-history-more', style: S.button,
                onClick: () => setVisibleSwitches(count => count + 5),
              }, t('failure.more'))),
            recent.length === 0 ? null : h('div', null,
              h('h3', { style: S.hint }, t('runtime.recent')),
              recent.slice().reverse().map((event, index) => h('div', {
                key: event.at + '-' + index, style: S.event,
              },
              h('span', { style: { ...S.mono, flex: '0 0 auto' } }, new Date(event.at).toLocaleTimeString()),
              h('span', { style: { overflowWrap: 'anywhere', minWidth: 0 } }, event.message)))))),
        rightCard(t('editor.sources'), '', sourceControls))

      return root(h(React.Fragment, null,
        loadError === '' && formError === '' ? null : h('p', { style: S.banner, role: 'alert' }, formError || loadError),
        h('div', { className: 'relay-workspace' }, editor, sidebar),
        picker === null ? null : h(SourcePicker, {
          catalog, loading: catalogLoading, error: catalogError, t,
          manualAccounts: manualAccounts.filter(account => account.enabled),
          onClose: () => setPicker(null),
          onReload: () => { void loadCatalog() },
          onPick: pickSource,
          onPickManual: (accountId, modelId) => appendRoute(accountId, modelId),
        }),
        concurrency === null ? null : h(ConcurrencyDialog, {
          state: concurrency, t,
          onClose: () => setConcurrency(null), onApply: applyConcurrency,
        }),
        secret === null ? null : h(SecretDialog, {
          state: secret, t,
          onClose: () => setSecret(null),
          onSaved: async () => { setSecret(null); await refresh() },
        })))
    }

    return {
      inject: ['slots', 'sessions'],
      apply(ctx) {
        let locale
        try {
          locale = ctx.get('locale')
        } catch {
          locale = undefined
        }
        if (locale !== undefined && typeof locale.register === 'function') {
          ctx.effect(() => locale.register('account-relay', { zh: DICT.zh, en: DICT.en }), 'account-relay: locale')
          if (typeof locale.bind === 'function') translate = locale.bind('account-relay')
        }
        const slots = ctx.slots
        const sessions = ctx.sessions.list
        const subscribe = callback => sessions.subscribe(callback)
        const getSnapshot = () => sessions.getSnapshot()
        function RelayPanel() {
          const sessionList = useSyncExternalStore(subscribe, getSnapshot)
          return h(Panel, { sessionList })
        }
        ctx.effect(() => slots.inject('sidebar.panellist', () => slots.register({
          name: 'sidebar.panellist', id: PANEL_ID, order: PANEL_ORDER, label: () => t('panel.title'),
        }, Glyph)), 'account-relay: sidebar entry')
        ctx.effect(() => slots.inject('main', () => slots.register({
          name: 'main', key: PANEL_ID,
        }, RelayPanel)), 'account-relay: panel')
      },
    }
  },
})
