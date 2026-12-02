# Changelog

## 0.5.0

- Adds the Account Relay provider and sidebar configuration to DeepSeek Harness.
- Reuses configured model sources with shared local concurrency limits, routing groups, session priorities and per-model reasoning mappings.
- Shows actual upstream attempts, queue reasons, line switches and post-turn protection in the sidebar.
- Records uncertain delivery after a transport interruption and stops automatic replay of that attempt.
