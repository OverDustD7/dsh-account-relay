/** Observe only the phase of DSH's live assistant frames. */
export function createAssistantActivity() {
  const attempts = new WeakMap()

  return {
    accept(agent, frame) {
      if (agent?.status !== 'running' || typeof frame?.attemptId !== 'string'
        || !Number.isSafeInteger(frame.revision)) return
      const previous = attempts.get(agent)
      const sameAttempt = previous?.attemptId === frame.attemptId
      if (previous !== undefined && frame.revision <= previous.revision) return

      let stage = 'request'
      switch (frame.type) {
        case 'start':
          break
        case 'chunk':
          if (sameAttempt && previous.stage === 'between') return
          if (frame.chunk?.type === 'reasoning-delta'
            || frame.chunk?.type === 'block-start' && frame.chunk.blockType === 'reasoning') stage = 'reasoning'
          else if (sameAttempt && previous.stage === 'reasoning'
            && frame.chunk?.type !== 'text-delta' && frame.chunk?.type !== 'tool-call-delta') stage = 'reasoning'
          break
        case 'end':
          if (previous !== undefined && !sameAttempt) return
          stage = 'between'
          break
        default:
          return
      }
      attempts.set(agent, { revision: frame.revision, attemptId: frame.attemptId, stage })
    },
    stage(agent) {
      return attempts.get(agent)?.stage ?? 'unknown'
    },
    clear(agent) {
      if (agent !== undefined) attempts.delete(agent)
    },
  }
}
