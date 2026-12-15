# Relay

Claude Code and Codex in one Mac window, on the Claude and ChatGPT plans you already pay for. No API keys.

**[Download for Mac (Apple silicon)](https://github.com/sumanthtps/relay/releases/latest)**: open the `.dmg`, drag Relay to Applications. The app is not notarized yet, so the first time macOS says it is from an unidentified developer: right-click Relay in Applications, choose Open, then Open again. You need Claude Code and/or Codex installed and signed in; Relay walks you through it on first launch.

Relay drives the official, unmodified `claude` CLI (headless stream-JSON, with permission prompts answered through a local MCP approval server) and `codex app-server` (JSON-RPC over stdio). It never reads either tool's credential files and strips `ANTHROPIC_API_KEY` / `OPENAI_API_KEY` from their environment.

## What works

- Direct chat on any Claude Code or Codex model, with a model picker and an effort selector (low to max), resumable sessions that land in each tool's own history.
- Orchestrator modes Direct, Auto (default) and Plan. The planner returns a JSON plan, a deterministic router assigns engine, model and effort per step, the plan card shows usage ranges, and auto-approve starts plans within budget after a countdown.
- The scheduler shares a worker limit per provider across plans. Independent reads can run concurrently. Editing steps in the same working directory wait for one another. Each plan has its own countdown and stop control.
- One approval policy for both tools: reads run, destructive commands, writes to outside systems and files outside the project ask; allow once, for this chat, or always.
- Usage stays at the bottom of the side panel. It shows provider limits when available and marks estimates with ≈.
- Connectors: reads MCP servers from `~/.claude.json`, `.mcp.json` and `~/.codex/config.toml`, and adds them to both tools through their own `mcp add` commands.
- In-app sign-in through `claude auth login` and Codex `account/login/start`.

## Working in chat

- Expand **Activity** to see the last five actions for a reply or plan. Click a row for details and any available output.
- Select text and click **Reply**. Repeat to add more passages, remove any you no longer need and send one question. **Side chat** keeps the follow-up separate.
- Open **Instructions** from Overview or the project Context tab. Save applies to the chat and its side chats, or to every thread in that project. Escape discards edits.
- Files and folders added in a project are shared across that project. Other chats use their own attachments. Relay rereads selections for new turns. Text previews include up to 16 KiB per file with a shared preview budget of about 48 KiB. Folders include up to 80 top-level names. Large files include their paths, and binary files use paths alone. Supported images are sent to the selected provider. Only attach material you want to share with the providers working on that request.
- The globe opens a sandboxed Chromium panel with a separate, in-memory browsing session. Enter an HTTP or HTTPS address, or click a web link in a reply. Select page text and click **Quote** to add the selection and source URL to the composer.
- **Artifacts** combines Relay outputs with locally recorded Claude Code and Codex files, changes and links. Refresh scans local history and Codex output folders. The list can include paths that have moved or been deleted. Files kept only in a cloud account and unrecorded writes may be absent.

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
npm run test:workflows
```

`npm test` runs unit and integration tests against fake `claude` and `codex` programs in `test/fakes`. `npm run test:ui` drives the built Electron app with Playwright against the same fakes and saves screenshots. `npm run test:workflows` exercises chat, context, the browser and artifact history with temporary local data. `REAL=1 npm run test:ui` uses your real signed-in CLIs and spends plan usage.

## Package

Tagging `vX.Y.Z` builds the DMG on GitHub and attaches it to the release. Locally:

```bash
npm run dist
```


```bash
npm run package
```

On Apple silicon this builds `release/mac-arm64/Relay.app` with a local ad hoc signature. The app has no Apple notarization. Quit any running copy of Relay before opening this build.
