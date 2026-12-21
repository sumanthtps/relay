# Relay: Local-first coding roadmap

Finish real coding tasks without running out of cloud usage. The existing single-file Ollama workflow is the baseline. The items below are not released.

## 1. Finish a real coding task locally

- [ ] **1. Multi-file coding agent:** Plan changes, stage related edits, and surface decisions before applying them.
- [ ] **2. Repository context:** Index symbols, imports, tests, and project rules; refresh on changes and respect excluded paths.
- [ ] **3. Sandboxed commands:** Isolate commands from secrets, the network, and the host by default. Enforce permissions outside the model and explain denied actions.
- [ ] **4. Test-driven repair:** Reproduce a failure, add a regression test, patch, and rerun without weakening assertions.
- [ ] **5. Checkpoints and rollback:** Preview and selectively accept a multi-file diff, then revert Relay edits without losing user changes. First slice: session-only undo of the last approved edit to the attached file.

**Gate:** In the macOS app with live Ollama, repair a seeded multi-file bug. Verify denied access, cancellation, stale-edit detection, and safe rollback.

## 2. Keep going when cloud usage runs out

- [ ] **6. On-device benchmarks:** Rank models on real coding tasks, memory use, and time to verified fix.
- [ ] **7. Quality-aware routing:** Select the smallest capable local model and explain escalation without silently falling back to paid inference.
- [ ] **8. Cloud-to-local handoff:** Resume from Relay-owned state: plan, reviewed changes, and failing tests. Identify missing state when the cloud provider cannot export it.
- [ ] **9. Usage budgets:** Offer local-only project policies and cloud limits where supported; require approval before sending code to a cloud provider.
- [ ] **10. Model management:** Manage multiple runtimes, downloads, updates, and cleanup with resource estimates before installation.

**Gate:** Simulate a cloud usage-limit failure and finish the same task locally without replaying edits or making unapproved cloud calls.

## 3. Integrate with engineering workflows

- [ ] **11. Parallel worktrees:** Isolate concurrent jobs and protect uncommitted user work.
- [ ] **12. Issue-to-PR:** Produce a draft GitHub PR with reproducible evidence after approval; never merge automatically.
- [ ] **13. PR review:** Flag changed behavior and missing coverage with file references and verification.
- [ ] **14. CI failure repair:** Distinguish infrastructure failures from regressions and propose patches supported by evidence.
- [ ] **15. IDE and CLI:** Start from a diagnostic, file, or terminal and review the same run in Relay.

**Gate:** Run two tasks concurrently; verify approval, branch isolation, and no duplicate PRs on retry.

## 4. Add specialized workflows

- [ ] **16. Browser-to-fix:** Reproduce a UI bug in an approved local or staging app, capture evidence, and generate a Playwright regression test.
- [ ] **17. Automation specialist:** Generate tests for approved scenarios using existing fixtures, data, and conventions.
- [ ] **18. Migration mode:** Upgrade dependencies or frameworks in independently reviewable batches with verification per batch.
- [ ] **19. Project integrations:** Scope access to approved issue trackers, docs, and test databases; require approval for writes.
- [ ] **20. Workflow recipes:** Version reusable workflows with explicit inputs, approval points, and completion checks.

**Gate:** Verify one browser-driven fix, one generated regression test, and one reversible migration using non-production test data.

## 5. Make Relay dependable for daily use

- [ ] **21. Durable jobs:** Persist run state so cancellation, restart, and recovery do not replay edits or commands.
- [ ] **22. Agent regression suite:** Start in milestone 1; measure verified fixes, bad edits, retries, and policy violations on repeatable fixtures.
- [ ] **23. Project memory:** Give users per-repo controls to inspect, edit, delete, or disable retained decisions.
- [ ] **24. Privacy and audit:** Record what was read, written, and sent by provider; enforce exclusions for secrets from milestone 1.
- [ ] **25. Team policies:** Enforce approved models, restricted paths, and permissions centrally; local settings may be stricter, not weaker.

**Gate:** Restart mid-run and verify clean recovery, complete audit records, and policy enforcement across every entry point.
