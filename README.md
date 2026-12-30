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

Open **Settings → Local Models** to use [Ollama](https://ollama.com/download/mac) without signing in to Claude or Codex. Start Ollama, then download a recommended model or choose one already installed. Installed Ollama models appear in chat and project model pickers. Selecting one gives you text chat with conversation history, project instructions, and attached or pinned text files. Auto mode never switches to a local model on its own; it runs only when you pick it. For images, connectors, or workspace tools, choose Claude Code or Codex.

## Working in chat

- Expand **Activity** to see the last five actions for a reply or plan. Click a row for details and any available output.
- Select text and click **Reply**. Repeat to add more passages, remove any you no longer need and send one question. **Side chat** keeps the follow-up separate.
- Open **Instructions** from Overview or the project Context tab. Save applies to the chat and its side chats, or to every thread in that project. Escape discards edits.
- Files and folders added in a project are shared across that project. Other chats use their own attachments. Thunder rereads selections for new turns. Text previews include up to 16 KiB per file with a shared preview budget of about 48 KiB. Folders include up to 80 top-level names. Large files include their paths, and binary files use paths alone. Supported images are sent to the selected provider. Only attach material you want to share with the providers working on that request.
- The globe opens a sandboxed Chromium panel with a separate, in-memory browsing session. Enter an HTTP or HTTPS address, or click a web link in a reply. Select page text and click **Quote** to add the selection and source URL to the composer.
- The puzzle piece beside the address adds Chrome extensions, from the Chrome Web Store or a folder. Each shows what it may read and do before it is added, and can be turned off or removed. They run only in the pages you open, never in those Claude or Codex open. Side panels, keyboard shortcuts, bookmarks, history and VPNs do not work in extensions here.
- Select text and click **Save to memory**, or open **Memory** from the chat header to add, edit or delete a note. Claude Code and Codex receive relevant notes on subsequent Thunder turns. Chats in the same project or custom folder share notes. Default home-folder chats share only with their side chats. Notes stay in Thunder’s local database. Settings → Your Thunder controls automatic note generation and manages separate global memories.

## Dia and your assistant

The day page is named after you: **Sumanth’s Assistant**, say. Settings → Dia → **Assistant name** changes whose name it carries. Dia, who works on your Mac, keeps her own name.

**To-dos** opens everything you keep. Type “waiting for Leah to sign the lease”, “learn the cello someday” or “water the ferns every 2 weeks”, or paste a list to add each line. The same panel holds what you wait for, someday things, habits, checklists you reuse, decisions from your meetings and a standup note. Week can spread your to-dos over its days, Plan points out clashes, and a meeting shows a Join button and what you wanted to bring up. None of this uses a model. **Draft replies in Slack** (Settings → Dia) writes answers to direct messages with ChatGPT and leaves them as drafts, never sent.

On that page, open Settings at the top right to choose sources, local times, quiet hours, notifications and the daily model allowance. Background runs and external connectors start off. Manual runs work with the schedule off and bypass the daily allowance. The allowance counts reported input, output and cache writes. It can be exceeded by a call in flight. Leave Thunder running for scheduled work. It does not wake the Mac.

- **The day** is one arc from morning to evening. The light sits at the current time. Drag it, use the arrow keys, or click a label to see the brief, your stories, a meeting, free time or the end of the day. The first visit each day opens on the brief.
- **Three things** float over the water. Each has a reason, a link to where it came from and, when a reply is needed, a draft. **Send with Dia** types the draft where it belongs and asks before it goes. When your connected apps show that something is finished, Dia shows the proof and you confirm it. She never ticks work off herself.
- **Listen** reads the current view aloud with a voice from your Mac and moves the light through the day. During a meeting the words appear without sound. Press Escape to stop.
- **To-dos.** The box at the bottom (⌘⇧F) reads lines such as `Call Meera tomorrow at 3pm`, `Water the plants every monday #home` or `Draft the report for 90 min by friday`. **To-dos** beside it lists everything by when it is due, and by list. Open one for notes, steps, a planned time, how long it takes, priority, lists and repeating. A to-do due at a time reminds you then, while Thunder is open.
- **Plan** shows a day by the hour. Drag to-dos onto it, move them with the mouse or arrow keys, or click an hour to add something. **Fill my free time** places the most important work around your meetings and leaves a third of the time free. It uses no model. Coming days open the same way from the week and month.
- **Ask.** Type a question in the same box and press Enter. The answer uses only what is already on this Mac: your to-dos, plans, meetings and reports. When it suggests changes, tick the ones you want. Nothing changes before that, and Undo takes them back. Asking uses a little of your plan.
- The box also finds to-dos, meetings, stories, reports and earlier questions as you type.
- **Meetings** come from Google Calendar through Claude Code, or from a line you add. Dia prepares questions beforehand. On macOS 26 or later, **Take notes** writes down the meeting app and your microphone. Get consent before starting. App audio includes other sounds from that app. Speech runs on device. Text goes to the writing provider for the decisions caught during the meeting and the recap. Stop from the page or the red menu bar indicator. No meeting audio is saved. You choose which actions to add to your work.
- **Read** shows five stories a day, one at a time, from public news, research papers, YouTube channels and selected workplace updates. **Keep** saves a story and brings more like it. Optional YouTube searches use Claude web search. Digest notifications require Eager mode.
- **Close** sends what is left to tomorrow or drops it.
- **Week**, **Month** and **Quarter** pull back from the same day. Each filled arc is a day's finished work; click one to see its summary, meetings and work. Set goals, tick them off, add to-dos on a date, or let Dia draft goals. The arrows go to earlier and later weeks, months and quarters, so next month can be planned now.
- **Dia** works in any Mac app. Press ⌘⇧J, then type or talk to her light. She reads the front window, clicks and types with her own pointer, and stops to ask before she sends, pays, deletes, posts or changes an account. Say or type more while she works and she adds it. Move the mouse to take over, or press Escape to stop. She can pin notes beside a window, draw on the screen to show you where something is, and run longer jobs **in the background** as small drops beside the light. She never types passwords. Turn on **Hey Dia** in Settings → Dia to wake her by voice; listening for it stays on this Mac. Live voice uses your Codex sign-in. The Dia page lists what she did, with **Follow up** and **Do again**.

**Clear Dia data** removes local Dia settings, reports, tasks, digest, plans and transcripts. It cannot delete data already shared with providers. Meetings and reports expire after 90 days. Unsaved digest entries and completed tasks expire after 30 days.

Mac builds use Swift and the macOS 26 SDK or newer. After building, run `node --import tsx test/e2e/dia.e2e.ts` for fake-account smoke coverage and `node --import tsx test/e2e/dia-daily.e2e.ts` for the whole page, and `node --import tsx test/e2e/assistant.e2e.ts` for the name, to-dos, planning and asking. All keep their windows invisible. `dia-daily.e2e.ts first` and `dia-daily.e2e.ts day` run its two halves. To test speech without microphone access, run `out/native/dia-listen clip sample.aiff` with an installed speech language.

## Shelf

Everything Claude Code and Codex made on this Mac, as covers on shelves. **Recent** groups chats and finished files by day. **Files** has a shelf for each kind: documents, slides, sheets, images and websites. **Other** holds code, settings and the rest. **Code** groups chats and code files by project. **Scheduled** shows the next 24 hours and manages tasks that repeat, and rules that start work from GitHub.

- Search looks at names, chats and the text inside files up to 1 MB. It does not read inside PDF, Word, slide or Excel files, and never opens files that can hold keys, such as `.env`.
- Press a cover to see the file large, with every chat that worked on it. The arrow keys go to the next one.
- Pin a file to keep it at the top, or make shelves of your own. The files stay where they are on disk.
- The bars show the last six weeks. Press one to see that day.
- Tick several files, or press them with ⌘, to ask about them in a new chat or copy them to a folder. Covers can be dragged into Finder and other apps.
- **Do later** holds small jobs. Thunder runs them, one at a time on each plan, in the last hour before a five-hour limit resets or the last twelve hours of a week. It always leaves the share you choose and never starts a job on credits. Thunder has to be open and the Mac awake.
- A scheduled task can prepare a change instead of an answer. It works in its own copy of a Git project, runs the project's checks and leaves the change for you to merge. **Update packages** installs into that copy, so install once in the project after merging.
- Rules can also start work from Slack, when a word you choose is written in a channel, or from Linear, when an issue is given to you or gets a label. Thunder looks every five minutes through the Slack or Linear app in ChatGPT, or through Linear signed in for Codex. Looking uses no model and writes nothing there.
- **Import files** adds files from elsewhere. Removing an import leaves the original on disk. Files that were moved or deleted are hidden until you show them in **Library options**, where you can also include the Codex outputs folder.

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
