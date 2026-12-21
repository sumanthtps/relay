# <img src="src/renderer/src/thunder.svg" width="42" align="center" alt=""> Thunder

Claude Code and Codex in one Mac window, on the Claude and ChatGPT plans you already pay for. No API keys.

**[Download for Mac (Apple silicon)](https://github.com/sumanthtps/relay/releases/latest)**: open the `.dmg`, drag Thunder to Applications. The app is not notarized yet, so the first time macOS says it is from an unidentified developer: right-click Thunder in Applications, choose Open, then Open again. You need Claude Code and/or Codex installed and signed in; Thunder walks you through it on first launch.

Thunder drives the official, unmodified `claude` CLI (headless stream-JSON, with permission prompts answered through a local MCP approval server) and `codex app-server` (JSON-RPC over stdio). It never reads either tool's credential files and strips `ANTHROPIC_API_KEY` / `OPENAI_API_KEY` from their environment.

## What works

- Direct chat on any Claude Code or Codex model, with a model picker and an effort selector (low to max), resumable sessions that land in each tool's own history.
- Orchestrator modes Direct, Auto (default) and Plan. The planner returns a JSON plan, a deterministic router assigns engine, model and effort per step, the plan card shows usage ranges, and auto-approve starts plans within budget after a countdown.
- The scheduler shares a worker limit per provider across plans. Independent reads can run concurrently. Editing steps in the same working directory wait for one another. Each plan has its own countdown and stop control.
- One approval policy for both tools: reads run, destructive commands, writes to outside systems and files outside the project ask; allow once, for this chat, or always.
- Usage starts collapsed at the bottom of the side panel. Click it to see totals for the current chat. It shows provider limits when available and marks estimates with ≈.
- Connectors: reads MCP servers from `~/.claude.json`, `.mcp.json` and `~/.codex/config.toml`, and adds them to both tools through their own `mcp add` commands.
- In-app sign-in through `claude auth login` and Codex `account/login/start`.

## Local Models

Open **Local Models** from the sidebar (or onboarding) to use [Ollama](https://ollama.com/download/mac) without signing in to Claude or Codex. Start Ollama, then download a recommended coding model, or choose one already installed. The fit guide estimates memory and storage for an 8K context; its four coding checks measure small example accuracy and speed on your Mac, not general model quality. Downloads require internet; chat goes only to the loopback Ollama service and does not fall back to a paid provider.

Ask a coding question or attach one UTF-8 source file (up to 12 KB). **Draft file edit** shows a proposed replacement and diff. Review or edit it, then use **Approve and write file** to update only that selected file. If the file changed meanwhile, reattach it. For JavaScript, **Run only node --check** parses the selected text or proposed replacement without executing it. Other suggested commands are text only; Relay flags some common risky patterns, but arbitrary shell execution is not available. Local chat is temporary and separate from project chats and the paid-provider orchestrator.

For read-only context, choose a project folder in Local Models, select up to four source files, and preview them. Hidden and credential-like files, symlinks, binary content and oversized files are excluded, but review the text yourself. Nothing is included until you tick the checkbox and choose **Ask locally** or **Draft file edit**. For a question, those excerpts become part of the temporary local conversation. For an edit, attach the target file separately; the other files remain read-only. **Undo last Relay edit** restores the most recent approved write for the active attachment if it has not changed on disk.

To group approved edits, choose a project context folder, draft and stage changes to two to four individually attached files, then review every diff before approving the batch. Relay checks all snapshots before writing; a late filesystem change can stop a batch after some files are saved. You can undo each confirmed write separately while this Local Models view is open, provided the file has not changed since Relay wrote it.

## Working in chat

- Expand **Activity** to see the last five actions for a reply or plan. Click a row for details and any available output.
- Select text and click **Reply**. Repeat to add more passages, remove any you no longer need and send one question. **Side chat** keeps the follow-up separate.
- Open **Instructions** from Overview or the project Context tab. Save applies to the chat and its side chats, or to every thread in that project. Escape discards edits.
- Files and folders added in a project are shared across that project. Other chats use their own attachments. Thunder rereads selections for new turns. Text previews include up to 16 KiB per file with a shared preview budget of about 48 KiB. Folders include up to 80 top-level names. Large files include their paths, and binary files use paths alone. Supported images are sent to the selected provider. Only attach material you want to share with the providers working on that request.
- The globe opens a sandboxed Chromium panel with a separate, in-memory browsing session. Enter an HTTP or HTTPS address, or click a web link in a reply. Select page text and click **Quote** to add the selection and source URL to the composer.
- Select text and click **Save to memory**, or open **Memory** from the chat header to add, edit or delete a note. Claude Code and Codex receive relevant notes on subsequent Thunder turns. Chats in the same project or custom folder share notes. Default home-folder chats share only with their side chats. Notes stay in Thunder’s local database. Settings → Your Thunder controls automatic note generation and manages separate global memories.

## Dia and Dia Daily

Use **Dia** for live assistance. In **Dia Daily**, open Settings on the right to choose sources, local times, quiet hours, notifications and the daily model allowance. Background runs and external connectors start off. Manual runs work with the schedule off and bypass the daily allowance. The allowance counts reported input, output and cache writes. It can be exceeded by a call in flight. Leave Thunder running for scheduled work. It does not wake the Mac.

- **Today** combines the morning brief, editable priorities, pending work and upcoming meetings. Use **Plans** to draft or accept quarter, month, week and day goals. Friday’s weekly report replaces the evening summary by default.
- **Meetings** uses Google Calendar through Claude Code. On macOS 26 or later, enable transcription and select the meeting app or microphone. Get consent before starting. App audio includes other sounds from that app. Speech runs on device. Text goes to the writing provider for recaps. Stop from the red menu bar indicator. No meeting audio is saved.
- **Digest** ranks public news, research papers, YouTube channels and selected workplace updates. Edit interests, mute terms, vote or bookmark stories. Optional YouTube searches use Claude web search. Digest notifications require Eager mode.
- **Dia** opens in a floating bar with ⌘⇧J. Press ⌘D to switch between typing and live voice. Live voice sends microphone audio and selected window video to Codex. For text requests during sharing, Guide places an on-screen marker without acting. Review actions shows one proposed action, names what will happen, and waits for approval. Suggestions expire after 30 seconds. You can check the result before asking for another action. You can copy the last spoken request into the text box and review it before sending. The live voice transport is separate. Select a visible window, then share it. Frames and conversation go to the selected CLI provider. Optional ongoing teaching sends changed frames at most once every five seconds. Optional dictation uses local speech recognition. Switch windows by stopping sharing and selecting another window. Use Stop sharing or press Escape twice to stop. Leave passwords and sensitive actions to the person at the keyboard.

The collapsible right sidebar opens **History** for saved reports.

**Clear Dia data** removes local Dia settings, reports, tasks, digest, plans and transcripts. It cannot delete data already shared with providers. Reports and meetings expire after 90 days. Digest entries and completed tasks expire after 30 days.

Mac builds use Swift and the macOS 26 SDK or newer. Run `npm run build` then `node_modules/.bin/tsx test/e2e/dia.e2e.ts` to exercise the UI with fake accounts. To test speech without microphone access, run `out/native/dia-listen clip sample.aiff` with an installed speech language.

## Taxila

**Recents** groups chats and suggested files by date. **Artifacts** combines local Claude Code and Codex history with Thunder outputs. Choose a project in **Spaces**, then filter by type or provider. **Suggested** prioritizes documents, media, sites and imports. **All** includes source files and other changes. **Code** lists project chats and code files. **Scheduled** manages recurring tasks.

Use **Import Claude artifacts** to reference files downloaded from Claude. Removing an import leaves the original file on disk. Cloud-only files are not synced. **Library options** lets you include Codex output folders. History can contain paths to files that have moved or been deleted.

## Plugins

- Use **New skill** or **New command** to write a reusable workflow for Claude Code or Codex. **Record skill** captures new user messages and tool names in one Thunder chat. Stop and review the draft, remove private details and replace one-time values before saving. Normal chat history still applies.
- Skills are saved under the provider’s user-level skills folder. Claude commands use `~/.claude/commands` and Codex prompts use `~/.codex/prompts`. Invoke them in the composer with `/name`, `$name` or `/prompts:name`. Use `$ARGUMENTS` in a Codex prompt to insert the text following the command.
- Choose a listed connector or add a custom HTTPS MCP server for either or both providers. Complete any required provider sign-in before using its tools.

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

### Harness checks

See [the Thunder 0.3 harness guide](HARNESS.md) for the 50 changes, test-first builds, wave approvals, evaluation and retries. Run `npm run test:build-flow` to exercise those paths in Electron with local fake providers.

Run `npm run test:dia-browser` to exercise the built Dia renderer in Chromium with simulated capture and an in-memory Electron bridge. Use Playwright’s Chromium install or set `DIA_CHROMIUM` to an existing binary. It checks the review, stop, expiry and capture workflows without provider calls. It does not verify native macOS video capture or Accessibility actions.

The fake-provider tests cover retry backoff, stalls, cancellation, token accounting, and failed prerequisites. Thunder retries transient failures up to twice and stalls once, with at most three attempts per turn. It avoids automatic replay of connector writes and turns where it observed a potentially mutating tool call.

The [orchestrator benchmark](test/bench/orchestrator-bench.ts) uses signed-in providers with full permissions in temporary projects and consumes plan usage. Run `npx tsx test/bench/orchestrator-bench.ts local` for all cases, or append `bugfix`, `feature`, or `research` to select one. Results go to `test/bench/result-local.json`. A passing run requires a completed plan and independent checks. The research check verifies file location and length only. Review its content separately.

## Package

After editing the [Thunder logo](src/renderer/src/thunder.svg), run `swift scripts/icon.swift` on macOS to regenerate the Dock and Finder icons.

Tagging `vX.Y.Z` builds the DMG on GitHub and attaches it to the release. Locally:

```bash
npm run dist
```


```bash
npm run package
```

On Apple silicon this builds `release/mac-arm64/Thunder.app` with a local ad hoc signature. The app has no Apple notarization. Quit any running copy of Thunder before opening this build.
