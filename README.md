# Hold Up Studio

Content library, email approvals, publishing, analytics, retention diagnostics, experiments and a versioned
production playbook for the **Hold Up** animated Shorts channel. Works with the animation pipeline in
`claude-animated-shorts` through an MCP server.

- Start here: [`CLAUDE.md`](CLAUDE.md) → [`docs/PROJECT-STATE.md`](docs/PROJECT-STATE.md) → [`docs/BLOCKERS.md`](docs/BLOCKERS.md)
- Setup & daily use: [`docs/OPERATIONS.md`](docs/OPERATIONS.md)
- What the platform APIs can actually do: [`docs/API-CAPABILITIES.md`](docs/API-CAPABILITIES.md)
- Requirements & traceability: [`docs/REQUIREMENTS.md`](docs/REQUIREMENTS.md)

```bash
pnpm install
pnpm --filter @holdup/server test
pnpm --filter @holdup/web build && WORKER_ENABLED=1 pnpm --filter @holdup/server start
```
