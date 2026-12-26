# Changelog

## 0.6.0

- Refresh eligible routes for queued requests when settings change. End a legacy unsent wait explicitly when reload cannot refresh its old filter.
- Release in-flight capacity at the stream's terminal event, and show the source a queued request is waiting for.
- Transport retries are off by default for new installations and older settings without a retry count. Explicit counts are preserved. Set a positive count to enable retries before output starts, with a default interval of 10 seconds. Retrying when delivery is uncertain can incur duplicate charges.

## 0.5.3

- Preserve native reasoning history for later requests to the same upstream provider and model.

## 0.5.2

- Fix image uploads when an enabled DSH catalog route supports image input. Preserve attachments and dispatch only to routes that also support the selected reasoning effort, when set.

## 0.5.1

- Preserve eligible priority assignments to an available fast route when protection expires and a lower-priority session still needs the freed regular slot.
- Record first-attempt successes and distinguish cancellation before dispatch, unknown submission and confirmed submission. The relay does not infer billing from a submission record.
- Prefer live DSH session activity over stale completed rows and keep the observed reasoning stage across a same-process reload.

## 0.5.0

- Adds the Account Relay provider and sidebar configuration to DeepSeek Harness.
- Reuses configured model sources with shared local concurrency limits, routing groups, session priorities and per-model reasoning mappings.
- Shows actual upstream attempts, queue reasons, line switches and post-turn protection in the sidebar.
- Records uncertain delivery after a transport interruption and stops automatic replay of that attempt.
