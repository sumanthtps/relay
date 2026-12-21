# Thunder 0.3 harness

## Try a reviewed build

Choose **Plan** and describe the outcome and how to check it. If the countdown starts, choose **Cancel** to review the draft. Open a step, choose **Edit spec**, then **Save spec**. For an implementation step, **Test first** adds an Oracle worker. **Add evaluator** adds a separate review of the results. Each extra worker consumes provider usage and counts toward the 12-step limit.

Turn on **Review between waves** to approve one group at a time. To make this the default for multi-wave plans, open **Settings → Permissions**. Otherwise Thunder starts ready steps as soon as their dependencies finish, subject to provider capacity and workspace locks.

For example, two independent reads can run in wave 1. The Oracle in wave 2 writes a regression test and runs `npm test`. Wave 3 implements the change and reruns `npm test`. Wave 4 evaluates the evidence. At each checkpoint, inspect the results, add optional guidance, and choose **Run wave** or **Stop**.

On failure, use **Review retry**. For a bad specification, select the completed Oracle for rework if it already ran, then edit the implementation criteria in the reopened draft. For a rejected implementation, select the implementation to redo it and the evaluation. Check the workspace and external services for partial effects before approving any retry.

## 50 changes

### Planning and routing

[Planner](src/core/planner.ts) · [Router](src/core/router.ts) · [Graph tests](test/build.test.ts) · [Routing tests](test/router.test.ts)

1. Read structured JSON containing Markdown fences inside the answer.
2. Reject empty or oversized goals and malformed step IDs before execution.
3. Normalize repeated inputs, tools and dependency edges.
4. Reject a direct answer that also asks Thunder to perform tool work.
5. Prompt the planner to represent a single tool action as a one-step plan.
6. Report the actual dependency cycle so the planner can repair it.
7. Route reviews using the writer on the relevant branch, including through intermediate reads.
8. Ignore a stale routing rule that names a model from the wrong provider.
9. Retain connector provider restrictions through manual model changes.
10. Revalidate saved dependencies at approval and refuse to start if a prerequisite is missing.

### Drafts and dependencies

[Plan card](src/renderer/src/PlanCard.tsx) · [Threads](src/renderer/src/Thread.tsx) · [Wave logic](src/shared/waves.ts) · [Electron workflow](test/e2e/build.e2e.ts)

11. Group work into numbered waves based on dependency depth, with progress for each wave.
12. Show prerequisite titles in the expanded step.
13. Expose plan controls inside project threads and detached thread windows.
14. Edit the worker goal before dispatch.
15. Edit the acceptance criteria and synchronize them with a pending Oracle.
16. Skip transitive dependents when a prerequisite is excluded.
17. Restore inherited skips while preserving steps explicitly excluded by the user.
18. Keep the evaluator downstream of the included work when the draft changes.
19. Remove an unstarted optional worker and repair its dependency links.
20. Recompute remaining budget estimates without charging completed prerequisites again.

### Scheduling and visibility

[Queue](src/core/scheduler.ts) · [Runner](src/core/relay.ts) · [Integration tests](test/relay.test.ts)

21. Prioritize ready steps that unlock the longest remaining chain.
22. Serialize recognized writers in parent and child workspaces.
23. Resolve symlink aliases before taking workspace locks.
24. Distinguish waiting for provider capacity from waiting for a workspace.
25. Show time spent waiting separately from execution time.
26. Accumulate step token usage across failed attempts and revisions.
27. Isolate an unexpected worker exception so independent workers can finish.
28. Identify failed prerequisites by name on blocked steps.
29. Preserve thread renames, pins, reminders and resolution changes during worker updates.
30. Stop a plan from starting in a different working folder after approval was requested.

### Human review

[Settings](src/renderer/src/Settings.tsx) · [Checkpoints](src/core/relay.ts) · [Restart recovery](src/core/db.ts) · [Notifications](src/main/index.ts)

31. Offer a persistent preference for reviewing multi-wave plans.
32. Override review mode per draft and cancel an active start countdown when configuring the build.
33. Pause after an approved wave before dispatching more work.
34. Pass an optional reviewer note to the next wave.
35. Ignore missing or mismatched wave numbers when resuming a checkpoint.
36. Restore a paused build and its waiting status across a restart.
37. Surface waiting checkpoints in the thread list and approval notifications.
38. Stop a paused build without starting the next wave.

### Verification and repair

[Evidence and outcome rules](src/core/build.ts) · [Provider adapters](src/core/workers.ts) · [End-to-end checks](test/e2e/build.e2e.ts)

39. Insert a test-writing Oracle ahead of a selected implementation, sharing its prerequisites.
40. Require an observed failing test command for the Oracle handoff.
41. Require an observed passing rerun of that command from the implementer.
42. Collect command outcomes and successful file edit paths from provider events.
43. Offer a separate evaluator with a bounded evidence packet and read-only instructions.
44. Validate the verdict and reason, rejecting failed, insufficient or malformed reviews.
45. Route a worker’s specification dispute to human review without automatic replay.
46. Prepare a manual retry of unfinished work while preserving successful steps.
47. Feed failure feedback to a selected completed step and reopen its dependents for rework.
48. Refuse a revision that would repeat a completed connector write.
49. Summarize multi-step failures directly from the runner and prevent a follow-up from overwriting a failed build with success.
50. Include wave order, models, usage, criteria, reviewer notes and evidence in thread Markdown exports.

## Evidence limits

The harness displays up to 16 recent command outcomes and 24 file paths per step. Test-first mode recognizes common standalone test runners such as `npm test`, `npx vitest run`, `pytest`, `go test` and `cargo test`. Use the same command for both runs. The implementer can run additional suites before or after the Oracle command. The latest result for that exact command must pass, even after it leaves the recent command history. Compound shell commands, unsupported wrappers and missing results may block the handoff. Thunder never executes a captured command itself.

An exit status alone cannot prove why a test failed or whether a test was weakened. Review the tests and diff when that matters. The evaluator receives worker summaries, selected commands and paths, not a full repository diff. Its verdict is a model judgment. Thunder leaves spec changes, merges, deployments and cleanup under user control. Stopping or retrying does not roll back files or external effects.

## Local verification

Run `npm run typecheck`, `npm test` and `npm run test:build-flow`. The Electron check uses an isolated profile and fake CLIs. It covers a four-wave project and a disputed specification corrected in a regular chat. The fixtures simulate provider events without executing a real project’s test command.
