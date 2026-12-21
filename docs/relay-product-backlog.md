# Relay product backlog

This is the 100-item implementation target. Do not mark a proposal done until its acceptance checks pass. Review the complete batch before opening a PR.

## 1. Chat, projects and session recovery
1. [ ] **Reliable session restoration:** Restore the exact project, chat, thread, draft and scroll position; detached windows cannot overwrite the main window’s state.
2. [ ] **Unified session dashboard:** Triage running, awaiting approval, failed, completed and archived jobs across providers and projects.
3. [ ] **Workspace layouts:** Save project-specific window and pane layouts, and recover cleanly when a monitor is disconnected.
4. [ ] **Search across sessions:** Index conversations, tool results and artifacts locally with project, date, provider and file filters.
5. [ ] **Session forks:** Branch from an earlier decision while preserving the original conversation, proposed changes and lineage.
6. [ ] **Provider-independent export/import:** Move a redacted transcript, decision log and patches between machines without exporting credentials.
7. [ ] **Cross-surface resume:** Continue the same job from an editor or terminal when the provider supports it; otherwise import a clearly labeled checkpoint.
8. [ ] **Ask a side question without losing context:** Pin passages, references and independently editable notes to side chats while preserving parent activity and navigation.
9. [ ] **Personal and work profiles:** Separate sessions, project roots, connector settings and provider accounts with visible active-profile context.
10. [ ] **Project template and environment doctor:** Bootstrap a repeatable project profile and diagnose missing CLIs, SDKs, auth, disk and permissions before a run starts.

## 2. Providers, limits and local models
11. [ ] **Capability-based model routing:** Route by context, tool support, speed, privacy and demonstrated task performance, not model name alone.
12. [ ] **Cloud-to-local continuation:** Resume from Relay-owned plans, approved patches and failing tests when cloud limits hit; disclose any missing provider state.
13. [ ] **Enforceable usage budgets:** Give each repo and job preflight estimates, capped cloud dispatch where supported, and a hard local-only switch.
14. [ ] **Provider status and usage timeline:** Separate actual usage from estimates; surface reported resets, unavailable data, throttle reasons and relevant auth state.
15. [ ] **Local coding benchmarks:** Rank installed models with a repeatable set of repair, explanation and test tasks on the current Mac, including latency and memory.
16. [ ] **Runtime and model manager:** Support multiple local runtimes through a stable adapter; manage verified downloads, updates, cancellations and disk cleanup.
17. [ ] **Hardware-aware defaults:** Use memory headroom, sustained load, free disk and context needs to pick settings rather than a static RAM threshold alone.
18. [ ] **Offline project mode:** Keep local sessions, repository search, drafts and review fully usable while downloads and cloud tools remain explicitly unavailable.
19. [ ] **Context compression with verification:** Preserve active files, decisions, errors and constraints when shrinking a conversation; show what was dropped.
20. [ ] **Model comparison lab:** Compare the same synthetic task and acceptance tests across local and cloud models with cost and outbound-data disclosures.

## 3. Coding agent and verification
21. [ ] **Repository context service:** Index definitions, imports, tests and project rules locally with excluded paths, refresh and provenance.
22. [ ] **Multi-file patch agent:** Stage related edits as one reviewable change set rather than rewriting a single attached file.
23. [ ] **Isolated test runner:** Run approved recipes in a disposable environment with independently enforced file, network and secret restrictions; no unrestricted shell by default.
24. [ ] **Test-driven repair:** Reproduce, add a regression test, fix, rerun and keep the original assertion strength.
25. [ ] **Multi-file checkpoints:** Accept or revert selected hunks without overwriting user edits, with conflicts surfaced before write.
26. [ ] **Parallel Git worktrees:** Give concurrent jobs independent branches and clean up only their own unused worktrees.
27. [ ] **Cross-repository tasks:** Coordinate changes, dependencies and review across explicitly approved repos, with a separate diff per repo.
28. [ ] **Plan-only approval gates:** Upgrade the existing plan flow with observable acceptance tests, prerequisites and explicit approval before high-impact phases.
29. [ ] **Independent verification mode:** Use a separate verifier and configured commands to validate claims instead of letting the editing model self-certify.
30. [ ] **Restart-safe job engine:** Persist queues, review decisions and action outcomes so resuming or retrying does not replay side effects.

## 4. Git, review and engineering integrations
31. [ ] **Git review workspace:** Browse staged/unstaged and agent/user changes separately, and stage or restore individual hunks after preview.
32. [ ] **Issue-to-draft-PR:** Import acceptance criteria and produce an approved draft PR with test evidence; never auto-merge.
33. [ ] **Behavior-focused PR reviewer:** Flag likely regressions and missing scenarios with stable file/line references and confidence.
34. [ ] **CI failure repair:** Group failures by root cause, link exact failed jobs, and distinguish infra noise from reproducible failures.
35. [ ] **IDE and CLI bridges:** Start jobs from a file, selection, terminal or diagnostic and open the same run in Relay.
36. [ ] **Structured debug attachments:** Share selected stack frames, logs, test failures or coverage without pasting an entire secret-bearing dump.
37. [ ] **Test and task console:** Show separate run channels, resource bounds, timeouts and stop controls for configured project tasks.
38. [ ] **Branch and PR health dashboard:** Surface base drift, required checks, approvals, conflicts and preview status without mutating branches.
39. [ ] **Migration batches:** Split framework or dependency upgrades into independently verifiable patches with changelog references and rollback points.
40. [ ] **Editor-style diff discussions:** Resolve hunk comments, keep outdated notes visible, and request a targeted revision rather than restarting chat.

## 5. Browser, QA and artifacts
41. [ ] **Browser-to-fix workflow:** Record a failing local/staging flow, link the trace to a proposed fix, and draft a Playwright regression.
42. [ ] **Playwright specialist:** Turn approved scenarios into specs that reuse project fixtures, stable locators and assertion conventions.
43. [ ] **Visual regression review:** Compare baseline/candidate screenshots with masks, breakpoints and explicit acceptance, not silent baseline replacement.
44. [ ] **Accessibility audit workspace:** Combine automated checks, manual findings, reproduction evidence and retests by flow.
45. [ ] **Failure bundle timeline:** Tie logs, traces, snapshots, diffs and reported steps to one incident with redaction and repeatable export.
46. [ ] **Browser profiles per project:** Offer isolated staging identities and session lifecycle controls without reusing personal cookies by default.
47. [ ] **Safe browser evidence capture:** Preview what page text, screenshot or trace will be sent, with first-class clipping and masking.
48. [ ] **Artifact lineage:** Show producer run, originating repo/commit, checksum, output changes and reproducibility for Taxila artifacts.
49. [ ] **Artifact recovery and deduplication:** Reconcile missing or renamed local files without deleting originals; support safe relink and version comparison.
50. [ ] **Trusted preview and sharing:** Preview documents, sites and media in a constrained viewer and confirm file scope, audience and expiry before share.

## 6. Extensions, connectors and repeatable workflows
51. [ ] **Connector health center:** Identify duplicate servers, wrong profile, unreachable endpoint, expired approval/auth and provider config drift in one place.
52. [ ] **Capability inspector:** List the actual tools exposed by each connector, affected data and whether they read or write before enablement.
53. [ ] **Scoped connector grants:** Set project-specific read/write access, expiration and revocation, separately from provider permissions.
54. [ ] **Reviewed skill packaging:** Version role instructions, allowed tools, test fixtures and compatibility as a portable project package.
55. [ ] **Project policy inspector:** Explain which project and folder rules apply and flag precedence conflicts before execution.
56. [ ] **Workflow recipes:** Upgrade skill recording into reviewed, parameterized workflows with named inputs, approval points and verification.
57. [ ] **Triggered task queue:** Queue and deduplicate relevant connector events, with project rules and human review for side effects.
58. [ ] **Lifecycle hooks:** Run approved formatter or validator recipes at predictable milestones with bounded permissions and useful failures.
59. [ ] **Extension trust levels:** Show source, publisher, changed permissions and update diff; disable questionable extensions without breaking project history.
60. [ ] **Connector action receipts:** Record exact destination, payload summary, approval, outcome and retry status for non-idempotent actions.

## 7. Dia, meetings and scheduled work
61. [ ] **Calendar provider independence:** Add separate calendar accounts/read scopes without forcing a coding provider to fetch all events.
62. [ ] **Consent-first transcription:** Show source and live indicator, and separately gate sharing transcripts with the summary provider.
63. [ ] **Transcript correction and speaker labels:** Correct timestamps, names and speaker separation before generating or sharing a recap.
64. [ ] **Evidence-linked action items:** Map every recap action to supporting transcript text, owner and due date; require review before creating external tasks.
65. [ ] **On-device recap option:** Keep transcription, summarization and history local for sensitive meetings where hardware supports it.
66. [ ] **Meeting follow-through queue:** Surface open actions and changes, with deduplicated reminders and draft-only follow-ups by default.
67. [ ] **Scheduling health and missed runs:** Show scheduled, skipped, delayed and device-asleep outcomes with configurable catch-up rules.
68. [ ] **Timezone-safe recurring tasks:** Resolve timezone/DST explicitly; preview next runs and prevent duplicate or late side effects after a wake.
69. [ ] **Digest provenance and feedback:** Deduplicate stories by underlying event, show why ranked, and separate sources from generated summaries.
70. [ ] **Dia live-action control center:** Pause media and tool access separately, show current target and allowed capabilities, and provide a visible stop control.

## 8. Privacy, policy and trust
71. [ ] **Outbound data preview:** Show selected files, excerpts, connector data and browser content by recipient before any sensitive send.
72. [ ] **Central secret exclusions:** Apply protected paths and redaction across indexing, attachments, logs, previews, export and provider context.
73. [ ] **Permission control center:** Inspect, expire and revoke remembered approvals by project, provider, command class and destination.
74. [ ] **Structured action approvals:** Show exact changed files, command, connector destination and effects rather than a vague action label.
75. [ ] **Run-level emergency stop:** Cancel provider, connector, media and local worker activity with explicit confirmation of what stopped.
76. [ ] **App-wide retention controls:** Inspect, export and purge local chats, memory, transcripts and artifacts; distinguish local deletion from provider retention.
77. [ ] **Project memory provenance:** Record note origin and last use, support version history, and preview which notes are shared on the next request.
78. [ ] **Renderer/browser/deep-link hardening review:** Audit navigation and IPC isolation defensively; block or confirm unexpected destinations and launches.
79. [ ] **Team policy profiles:** Apply approved model, provider, project path and connector policies centrally, with local settings allowed to be stricter.
80. [ ] **Privacy-preserving support package:** Export an opt-in, previewable diagnostic bundle with redaction and a reproducible synthetic case.

## 9. macOS UX and accessibility
81. [ ] **Interactive sample workspace:** Teach plan, approve, stop and review on a demo repo without setting up a paid provider.
82. [ ] **Searchable native settings:** Group preferences by task, expose profile/project precedence, and make consequential defaults discoverable.
83. [ ] **Keyboard command palette:** Navigate projects, inspect changes, open approvals and switch models with remappable shortcuts.
84. [ ] **Job-center menu bar:** Show active runs, approval requests and stop controls without leaving the current editor.
85. [ ] **Notification inbox and focus modes:** Group actionable events by project and honor quiet hours without hiding urgent approvals.
86. [ ] **Screen-reader transcript mode:** Provide useful announcement batching, message landmarks and predictable navigation for live output.
87. [ ] **Accessible diff and approval flows:** Support hunk landmarks, non-color cues, restored focus and end-to-end keyboard review.
88. [ ] **Display accessibility:** Persist zoom, honor reduced motion and high contrast, and validate content density with large text.
89. [ ] **Local-first status design:** Make offline state, pending approvals and currently active provider unmistakable across surfaces.
90. [ ] **Project-sized information density:** Give power users filterable split views and newcomers a progressive interface hiding unavailable controls.

## 10. Reliability, distribution and maintainability
91. [ ] **Tag-safe releases:** Validate the exact tag/commit before publishing; branch dispatch should produce a non-release build.
92. [ ] **Signed and notarized installer:** Ship Developer ID signing and notarization with Gatekeeper checks on a clean Mac.
93. [ ] **Safe updates:** Use signed stable/beta feeds, migration compatibility, deferred restarts during runs and a recoverable previous version.
94. [ ] **Packaged-app quality gates:** Test the actual installed DMG on clean install, upgrade, offline launch, sleep/resume and provider disconnect.
95. [ ] **PR regression CI:** Require typecheck, fake-provider integration, keyboard/a11y smoke and focused migration tests before merging.
96. [ ] **Renderer crash recovery:** Preserve drafts and current session after a native window crash without restarting previous tool side effects.
97. [ ] **Database backup and migration verification:** Back up before schema changes and prove restoration on representative older data.
98. [ ] **Performance budgets:** Benchmark launch, long chats, log bursts and indexing on typical Macs; apply backpressure and virtualization.
99. [ ] **Provider compatibility contract tests:** Validate supported CLI versions, streaming events, approval states and error mapping with recorded redacted fixtures.
100. [ ] **Product evaluation suite:** Track verified task success, failed assertions, rejected edits, cost, privacy policy failures and user time saved per release.
