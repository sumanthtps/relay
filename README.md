# Relay

Claude Code and Codex in one Mac window, on the Claude and ChatGPT plans you already pay for. No API keys.

Relay drives the official, unmodified `claude` CLI (headless stream-JSON, with permission prompts answered through a local MCP approval server) and `codex app-server` (JSON-RPC over stdio). It never reads either tool's credential files and strips `ANTHROPIC_API_KEY` / `OPENAI_API_KEY` from their environment.

## What works

- Direct chat on any Claude Code or Codex model, with a model picker and an effort selector (low to max), resumable sessions that land in each tool's own history.
- Orchestrator modes Off, Auto (default) and Plan. The planner returns a JSON plan, a deterministic router assigns engine, model and effort per step, the plan card shows usage ranges, and auto-approve starts plans within budget after a countdown.
- Scheduler with dependencies, at most N workers per tool, one editing step at a time, one-tier escalation on failure, and failover to the other plan when one hits its limit.
- One approval policy for both tools: reads run, destructive commands, writes to outside systems and files outside the project ask; allow once, for this chat, or always.
- Codex limits read exactly from app-server; Claude limits estimated from runs and rate-limit events.
- Connectors: reads MCP servers from `~/.claude.json`, `.mcp.json` and `~/.codex/config.toml`, and adds them to both tools through their own `mcp add` commands.
- In-app sign-in through `claude auth login` and Codex `account/login/start`.

## Develop

```bash
npm install
npm run dev
```

```bash
npm test
```

```bash
npm run test:ui
```

`npm test` runs unit and integration tests against fake `claude` and `codex` programs in `test/fakes`. `npm run test:ui` drives the built Electron app with Playwright against the same fakes and saves screenshots. `REAL=1 npm run test:ui` uses your real signed-in CLIs and spends plan usage.

## Package

```bash
npm run package
```

Builds an unsigned `Relay.app` in `release/mac-arm64`.
