import fs from 'node:fs'
import path from 'node:path'
import { settingsPath } from './settings.js'

const LIMIT = 100

/** Keep the relay's bounded, structured failure trace in the local DSH data directory. */
export class FailureHistory {
  constructor(file = path.join(path.dirname(settingsPath()), 'failures.json'), limit = LIMIT) {
    this.file = file
    this.limit = limit
  }

  read() {
    try {
      const rows = JSON.parse(fs.readFileSync(this.file, 'utf8'))
      if (Array.isArray(rows)) return rows.slice(-this.limit)
    } catch {
      // First run or an unreadable previous history must not block the provider.
    }
    return []
  }

  append(row) {
    // An in-flight request can outlive the plugin instance that started it.
    const rows = this.read()
    rows.push(row)
    if (rows.length > this.limit) rows.shift()
    fs.mkdirSync(path.dirname(this.file), { recursive: true })
    const temporary = `${this.file}.${process.pid}.tmp`
    fs.writeFileSync(temporary, JSON.stringify(rows), 'utf8')
    fs.renameSync(temporary, this.file)
  }

  list() {
    return this.read().reverse()
  }
}

/** Persist assignment changes without treating same-route retries as switches. */
export class RouteHistory {
  constructor(file = path.join(path.dirname(settingsPath()), 'routes.json')) {
    this.history = new FailureHistory(file, 300)
  }

  record(attempt) {
    if (!attempt.sessionId) return
    const previous = this.history.read().findLast(row =>
      row.sessionId === attempt.sessionId && row.relayModelId === attempt.relayModelId)
    if (previous?.accountId === attempt.accountId && previous?.upstreamModel === attempt.upstreamModel) return
    this.history.append({
      ...attempt,
      trackedSince: previous?.trackedSince ?? attempt.at,
      switchCount: previous === undefined ? 0 : previous.switchCount + 1,
      ...(previous === undefined ? {} : {
        from: { accountId: previous.accountId, accountLabel: previous.accountLabel, upstreamModel: previous.upstreamModel },
      }),
    })
  }

  list() {
    return this.history.list().filter(row => row.from !== undefined)
  }
}
