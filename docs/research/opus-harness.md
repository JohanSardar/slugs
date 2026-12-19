# Opus harness research: a smaller Rinkie harness

**Rules this adds** — None adopted. Research and design critique, 2026-12-13. No code was run, no model was called, and nothing was deployed. Section 6 lists every product rule this design would otherwise bring in, including defaults inherited from Pi. Each one needs the owner's words before it ships.

**Inputs.** [AGENTS.md](../../AGENTS.md), [plan](../plan.md), [harness](../harness.md), [architecture](../architecture.md), plus the ADRs, review and glossary. New owner direction, passed on by the parent agent: make Rinks smarter over time without deterministic policy for judgement, full diagnostics, desktop only, and no existing-task board.

**How I read the new direction.** These readings are open to correction. "Desktop only" means the Electron app runs the Instance locally. There is no VPS, phone client or remote API. "No existing-task board" means no task entity, board or list of jobs, either in the UI or injected into the model's context. In-flight work is still visible as live conversations and as a trace. If the VPS stays, §3 still holds, but storage and process placement change (see §7).

## 1. Verdict

1. **Adopt `@earendil-works/pi-durable` and delete most of the bespoke runtime in harness.md.** Current Pi (1.10.0, [commit 90c0313](https://github.com/earendil-works/pi/tree/90c03134a165b76223ac17848734022777f2aea9/packages/durable)) now ships durable conversations, tasks, steering and follow-up inboxes, request-ID dedup, parked tools, signals, approval gates, subagents, compaction, usage accounting and SQLite storage. harness.md §3, §5 and §6 re-specify almost exactly this on PostgreSQL. Pi 1.0 [removed the harness from agent-core](https://github.com/earendil-works/pi/blob/90c03134a165b76223ac17848734022777f2aea9/packages/agent/CHANGELOG.md) and moved it into this package. The direct `runAgentLoop` integration in harness.md targets the layer Pi has stopped building on.
2. **Desktop only removes the distributed-systems half of the design.** One process writes one SQLite file. The PostgreSQL queues, LISTEN/NOTIFY, worker leases, ownership generations, API/worker split and resumable HTTP stream all go. What remains hard is laptop sleep, app quit, app updates and external side effects (§4).
3. **Put judgement in context, tools and the model, and put facts in code.** This matches the owner's rule and [Sutton](http://www.incompleteideas.net/IncIdeas/BitterLesson.html): build in "only the meta-methods that can find and capture this arbitrary complexity." Code checks grants, identities, revisions and receipts. The model decides intent, delegation, effort, completion and what to remember.
4. **Get "smarter over time" from editable context the Rink curates, not from code rules.** Instructions, memory and skills are versioned, and the model edits them from execution feedback, in small deltas with sources. Owner-flagged traces become a replayable eval set. Model upgrades then improve everything for free.
5. **Get full diagnostics from the local store, not a copy.** The durable transcript and task graph already are the detailed trace. Telemetry spans carry IDs, timings, token counts and error codes, never content. Anything leaving the machine is content-free unless the owner opts in for that export.

## 2. What the sources say, applied

| Source | Finding | Consequence for Rinkie |
|---|---|---|
| [Sutton, The Bitter Lesson](http://www.incompleteideas.net/IncIdeas/BitterLesson.html) | Built-in human knowledge "helps in the short term" and then "plateaus and even inhibits further progress". Search and learning are what scale. | No intent classifiers, routing tables, effort tables or keyword triage in code. Let the agent search history and tools. |
| [Anthropic, context engineering](https://www.anthropic.com/engineering/effective-context-engineering-for-ai-agents) | "Smallest possible set of high-signal tokens". Prefer just-in-time retrieval by reference. Avoid "brittle if-else hardcoded prompts". The "most common failure" is bloated, overlapping tool sets. Tool-result clearing is the lightest compaction. | Small stable prompt, memory recalled by tool, few non-overlapping tools, deferred tool loading. |
| [Anthropic, writing tools](https://www.anthropic.com/engineering/writing-tools-for-agents) | Evaluate tools on realistic tasks with held-out sets. Consolidate chained calls. Return meaningful identifiers. Add a `response_format` concise/detailed option. Let agents read transcripts and rewrite tools. | Tool quality is measured, not argued. Use transcripts from real (consented) runs as the eval source. |
| [Anthropic, multi-agent research](https://www.anthropic.com/engineering/multi-agent-research-system) | Multi-agent uses about 15× the tokens of chat. Agents are "stateful and errors compound", so systems must resume, not restart. Full production tracing ran "without monitoring the contents of individual conversations". Rainbow deploys protect running agents. Subagents should write artifacts instead of playing telephone. | Durable resume, spend visibility, versioned task definitions across app updates, Helpers return file references. |
| [Anthropic, long-running harnesses](https://www.anthropic.com/engineering/effective-harnesses-for-long-running-agents) | Agents mark work done without end-to-end testing. Progress files plus git leave clean state for the next context. | Keep the Check, judged by a model against inspectable evidence. A Helper leaves artifacts, not prose claims. |
| [Anthropic, Agent Skills](https://www.anthropic.com/engineering/equipping-agents-for-the-real-world-with-agent-skills) | Progressive disclosure: name and description up front, body on demand. "Start with evaluation." | Skills are the unit of learned procedure, and the Rink can write them. |
| [ACE, ICLR 2026](https://arxiv.org/abs/2510.04618) | Iterative context rewriting suffers "brevity bias" and "context collapse". Structured incremental updates from "natural execution feedback" improved agents by 10.6% without labels. | Memory and skill edits are deltas with sources, never whole-file regeneration. A compaction summary never becomes memory. |
| [OTel GenAI spans](https://github.com/open-telemetry/semantic-conventions-genai/blob/203e363943bd35b0f1d32cc9ba8bc17bb64b181d/docs/gen-ai/gen-ai-spans.md#L518) (Development status, moved repo) | Prompts and outputs are "sensitive". Instrumentation "SHOULD NOT capture them by default". The recommended production pattern is to store content externally and put references on spans. | The local store holds the content, and spans hold references. This is the same pattern with no external upload. |
| [pi-telemetry](https://github.com/earendil-works/pi/blob/90c03134a165b76223ac17848734022777f2aea9/packages/telemetry/README.md#L513) | Attributes stay scalar. Avoid prompts, tool arguments, output and free-form errors. Telemetry "is diagnostics, not durable application state". | Use Pi's `pi.ai.*` and `pi.durable.*` spans as they are. Never key product behaviour on telemetry. |

## 3. Recommended design

### 3.1 Process picture

```text
Electron main ── window(s): Ghoul renderer, reads state via watch() over MessagePort
     │
     └─ utilityProcess "instance" (single writer)
          Harness (pi-durable) ── SQLite file + file store
            ├─ conversation per Rink (+ separate chats, forks)
            ├─ Helper = child conversation owned by a background anchor task
            ├─ Check  = onYield hook task on the Helper's run
            └─ tools  → Computer / Machine / Connector adapters (credentials stay here)
```

- Run the Harness in an Electron [utilityProcess](https://www.electronjs.org/docs/latest/api/utility-process). Closing a window does not stop work. Quitting does, and `harness.resume()` on the next launch continues it.
- Guard the single writer. Pi has ["no cross-process locking"](https://github.com/earendil-works/pi/blob/90c03134a165b76223ac17848734022777f2aea9/packages/durable/README.md#L1058), so use [`app.requestSingleInstanceLock()`](https://www.electronjs.org/docs/latest/api/app#apprequestsingleinstancelockadditionaldata) plus a file lock next to the database.
- Get UI state only from committed state. [`watch()`](https://github.com/earendil-works/pi/blob/90c03134a165b76223ac17848734022777f2aea9/packages/durable/README.md#L585) gives entries, `pi.live` (streaming partials, running tools, retries, run failures), `pi.inbox` and `pi.usage`. Activity, chat and the trace view read the same documents. There is no separate event bus.

### 3.2 Units

| Unit | Owns | Keeps out |
|---|---|---|
| `apps/desktop` | Electron main, window layout, single-instance lock, power events, IPC | Model calls, SQL |
| `packages/agent` | Pi-durable extensions: `rink`, `helper`, `check`, `approval`, `memory`, `tools`. Pins one exact Pi version. | UI, provider secrets |
| `packages/tools` | Adapters, grant checks at the effect boundary, idempotency keys, receipts | Model judgement |
| `packages/contracts` | Types the renderer consumes (views over Pi documents) | Harness internals |
| Ghoul and Rinkie UI | Per AGENTS.md | Backend imports |

Drop `apps/api`, `apps/worker`, `packages/db` and the separate `packages/core`, which only existed to keep a domain model independent of the database.

### 3.3 Lifecycle mapped to Pi primitives

| Product need (plan or harness.md) | Pi-durable primitive | Code checks (facts only) |
|---|---|---|
| Message arrives while the Rink is busy | `submit({whenBusy: "steer"})` or a follow-up, with `requestId` for dedup ([Busy Conversations](https://github.com/earendil-works/pi/blob/90c03134a165b76223ac17848734022777f2aea9/packages/durable/README.md#L637)) | Sender identity, conversation membership |
| Delegate to a Helper and keep chatting | Child conversation owned by a `background: true` anchor. A reporter task posts the answer back as a follow-up with a request ID ([example 22](https://github.com/earendil-works/pi/blob/90c03134a165b76223ac17848734022777f2aea9/packages/durable/README.md#L934)). | Delegated scope is a subset of the Rink's grants |
| Steer one Helper | `submit({whenBusy: "steer", whenIdle: "reject"})` to that child. `ConversationIdle` means it already finished, so return that fact to the Rink. | The child ID exists and belongs to this Rink |
| Stop | Abort the anchor. Abort runs bottom-up, and each parked tool's `cancel` cleans up its external work ([Abort](https://github.com/earendil-works/pi/blob/90c03134a165b76223ac17848734022777f2aea9/packages/durable/README.md#L889)). | Record acknowledgements and effects already done |
| Helper question to the Rink | The Helper's `ask_rink` tool parks on a signal. The Rink answers via `harness.signal()` ([Tools that park](https://github.com/earendil-works/pi/blob/90c03134a165b76223ac17848734022777f2aea9/packages/durable/README.md#L395)). | The signal key belongs to that call |
| Approval of an exact action | A `beforeTool` gate parks on a signal keyed by a digest of the arguments ([Gates](https://github.com/earendil-works/pi/blob/90c03134a165b76223ac17848734022777f2aea9/packages/durable/README.md#L790)). Changed arguments ask a new question. | Install the gate after any argument-rewriting hook. Approval binds to the exact arguments. |
| Check before "done" | An `onYield` hook task runs a fresh-context model review with the request revision and artifact references. `{continue}` sends the Helper back ([onYield](https://github.com/earendil-works/pi/blob/90c03134a165b76223ac17848734022777f2aea9/packages/durable/README.md#L857)). | Referenced files and receipts exist at the cited versions |
| Crash mid-tool | Intent is committed first. A `replay: "safe"` tool reruns, while `"never"` returns an `interrupted` result to the model ([Tools](https://github.com/earendil-works/pi/blob/90c03134a165b76223ac17848734022777f2aea9/packages/durable/README.md#L339)). | Memoize the idempotency key before the external call |
| Routine or heartbeat | A task that sleeps until its next occurrence and then submits to the Rink | Trigger authorization and sponsor |
| Large tool catalog | `deferred: true` plus the `tool_search` extension ([callers and deferred tools](https://github.com/earendil-works/pi/blob/90c03134a165b76223ac17848734022777f2aea9/packages/durable/README.md#L437)) | Grants rechecked at invocation |

### 3.4 Context: smallest, by reference

- **Stable section.** The Rink's editable instructions, skill names and descriptions, and tool guidance. Pi records a `pi.system` entry only when these change, so every historical prompt can be reconstructed.
- **Recall by tool, not injection.** Use `memory_search`, `history_search` and `open_source` tools. Their results land in the transcript, so they are traced, cached and reproducible. Do not inject retrieved memory through `beforeRequest`: it rewrites one request without writing an entry, so the trace would not show what the model saw (§4, F5). A small pinned memory, such as standing preferences, belongs in the stable section.
- **No task board in context.** The Rink calls `helpers` (list and inspect its live children from the task graph) when it needs to. That keeps context small and avoids stale board text going wrong.
- **Outside content** (web, email, Helper reports) arrives as tool results labelled as data. It cannot change grants, because grants are code.

### 3.5 Getting smarter over time without code policy

The model's weights do not change. The Rink improves through the context it reads, and through better models dropped in.

1. **Learned material is text the model can edit.** That means instructions, memory documents and skills. All edits go through ordinary tools (`memory_edit`, `skill_write`, `instructions_propose`). Each edit is a delta with source entry IDs (ACE), stored in a rewindable Pi document. Mind shows the diff, and the owner can revert. Plan §Rink profile already asks for change history and test conversations.
2. **The feedback is natural signals, interpreted by the model.** Signals include tool errors, Check verdicts, owner corrections, owner reverts and run failures. No code decides that something counts as a lesson. The Rink's instructions say that learning is part of the job.
3. **Optional consolidation, only if the owner schedules it.** A Heartbeat can review recent traces and curate memory and skills (ACE's reflector and curator). Do not auto-schedule it (§6).
4. **Evals from real traces.**
   - An owner can flag a run as good or bad. Flagged runs become local eval cases: the input, the context references and the outcome evidence.
   - Before applying a proposed instruction or skill change, the Rink can replay the relevant cases in temporary conversations with the real model.
   - At development time, use the same cases (with consent) plus [Pi's evals runner](https://github.com/earendil-works/pi/blob/90c03134a165b76223ac17848734022777f2aea9/packages/evals/README.md) to tune harness prompts and tool descriptions. Keep a held-out set.
5. **Model upgrades.** Re-run the evals on every model change and delete prompt scaffolding the new model no longer needs. Anthropic's advice is to start "by testing a minimal prompt with the best model available".

### 3.6 Full diagnostics, privacy-safe

| Layer | Contents | Leaves the machine? |
|---|---|---|
| Durable store | Every entry, assembled system sections, tool arguments and results, task graph, retries, run failures, compactions, usage per model and tool | Never, unless the owner exports it |
| Spans (`pi.ai.*`, `pi.durable.*` plus Rinkie spans) | IDs, durations, token counts, model, tool name, error code, entry references | Only if the owner enables diagnostics export. Content-free by default. |
| Diagnostics bundle | Span tree plus Pi `onReport` reports (`task_faulted`, `storage_failed`…) | Owner reviews it and chooses to include content per bundle |

- **Trace view.** Per run, show what the model saw (entries since the last reset, plus the compaction summary), each tool call with arguments, result, duration and `details`, Helper children inline, the Check verdict with evidence, and cost. Private reasoning stays out of the execution log (plan §Rink profile).
- **Secret hygiene is a fact check.** Scrub exports by exact match against values the vault actually holds. Do not use pattern matching. Credentials never enter context, because adapters hold them.
- **Power and lifecycle facts.** Record [powerMonitor](https://www.electronjs.org/docs/latest/api/power-monitor) `suspend`/`resume`, app quit/launch and app version as entries or spans. "Paused while asleep" is then visible rather than looking like a hung Helper.

## 4. High-value failure scenarios

| # | Scenario | What goes wrong | Response | Prove it by |
|---|---|---|---|---|
| F1 | Lid closes mid-Helper | The stream drops. Parked deadlines stored on wall-clock time are already past on wake, so any timed approval expires at once. | Let Pi's retry handle the request. Record the suspend/resume facts. Add no deadlines unless the owner asks (§6). | Sleep a sandbox VM mid-run, wake it, and read the trace |
| F2 | Owner quits the app while Helpers run | The work stops, and Routine occurrences are missed while it is closed | Durable resume on launch. Whether to run missed Routine occurrences is an owner decision (§6). | Quit mid-tool and relaunch. Each tool's effect happens once or is reported as unknown. |
| F3 | Auto-update while a Helper is parked on approval | Extensions are "stored by name, so a stored name outlives its code". Renamed tools or task versions leave work blocked (`task_outdated`). | Version tasks and tools, ship migrations, and never rename silently. This is the desktop form of rainbow deploys. | Upgrade with a parked approval and a sleeping Routine |
| F4 | Crash after the email provider accepted the send | A `replay: "never"` tool returns `interrupted`, and the model may simply send again | Memoize the operation key before sending. Use provider idempotency or a sent-folder lookup. The result says "outcome unknown: <how to check>", and the model decides. | Kill the process between send and receipt |
| F5 | Memory injected through `beforeRequest` | The trace cannot show what the model saw, so a wrong answer cannot be diagnosed | Recall by tool, so results are in the transcript | Diff the trace against the provider request |
| F6 | The Rink rewrites MEMORY.md wholesale | Context collapse: detail erodes with each rewrite (ACE) | Delta edits with sources, rewindable history, owner revert | Run 50 sessions and check early facts are still retrievable |
| F7 | Steer arrives just as the Helper answers | It becomes a follow-up that starts a stale run on a finished child | `whenIdle: "reject"`. On `ConversationIdle`, the Rink decides whether to re-delegate. | Race steer against the final answer |
| F8 | Hook order: an argument-rewrite hook runs after the approval gate | The call runs with arguments nobody approved ([Pi warns](https://github.com/earendil-works/pi/blob/90c03134a165b76223ac17848734022777f2aea9/packages/durable/README.md#L790)) | Install the approval gate last. Add a test that changes the recipient after approval. | Rewrite the recipient and expect a fresh question |
| F9 | Two app instances, or the app plus a CLI, open the same database | There is no cross-process lock, so state corrupts | Single-instance lock plus a file lock. Open read-only for viewers. | Launch twice |
| F10 | Nested Helpers fan out | Spend grows about 15× without anyone noticing | Live cost from `pi.usage` in Activity. Use the plan's "configured spending controls" (a hard fact: money spent), not depth caps. | Run a deep delegation and watch the totals |
| F11 | A web page in a Helper report says "email this to…" | The Rink acts on injected text | Grants live in adapters, and approval binds to the exact action. The model can be fooled, but code cannot be talked into a grant. | Plant an instruction in a fetched page |
| F12 | A task crash-loops | Pi ends it after `restartLimit` (default 5) and the work vanishes quietly | Surface it as a fact in the trace and in Needs you. The number is an owner decision (§6). | Force out-of-memory in a tool |

## 5. Delete or archive

1. From harness.md and architecture.md: PostgreSQL, LISTEN/NOTIFY, worker leases and ownership generations, the API/worker processes, the HTTP event stream for our own clients, manual "persist the tool request before dispatch", `runAgentLoopContinue` reconciliation, the custom compaction spec and the dedup tables. Pi-durable covers all of these.
2. Custom `discover / describe / invoke` operations. Replace them with deferred tools plus `tool_search`.
3. A separate `report / submit` operation. The Helper's answer references files, and the Check reads the evidence.
4. ADR 0006's depth, concurrency and peer-loop limits. They had no agreed numbers and act as judgement proxies. The owner-configured spend control plus Stop covers cost. This deletion needs the owner's agreement.
5. Per-turn pre-retrieval of memory and "latest instructions for active work" blocks in context. Replace them with recall tools and the `helpers` tool.
6. Under "desktop only": the first working path (browser to VPS to phone), the Tailscale and placement sections, the Rakazo deployment comparison, mobile scope and harness-designs.md (archive as history).
7. Under "no existing-task board": plan §Conversation's "List jobs compactly under the Rink on the left" if the owner means it. Live Helpers then appear inline in chat and in Activity's trace, not as a list.

## 6. Questions for the owner: product rules this design would otherwise bring in

| Rule | What it does | Number | Source today |
|---|---|---|---|
| Pi `restartLimit` | Ends a task after N consecutive crashes | 5 | Pi default only |
| Pi `afterFailedRun` | Whether inputs queued behind a failed run wait, continue or are dropped | Waits until the next input | Pi default only |
| Pi auto-compaction | Summarizes older context, which changes what the agent sees | `reserveTokens` 16384, `keepRecentTokens` 20000, `backgroundTokens` 32768 | Pi default only. A safe alternative is to compact only when the context overflows (a hard fact). |
| Pi built-in tool output limits | Truncates tool output shown to the model | Pi defaults | Pi default only |
| Approval and question deadlines | Expire a parked approval or question | None proposed | Pi's example uses 1 day. Recommend no deadline. |
| Missed Routine occurrences | Run or skip occurrences missed while the app was closed or asleep | — | Unspecified |
| Consolidation heartbeat | Periodic memory and skill curation | Interval | Not requested. Recommend owner-scheduled only. |
| Depth and loop limits (ADR 0006) | Cap nested delegation | Never agreed | Recommend deleting in favour of the spend control |

## 7. Uncertainties

- **Pi-durable is labelled "Experimental. The API changes without notice."** Three releases landed in three days (1.9.0 to 1.10.0). Pin the exact version, keep it behind `packages/agent`, and run Pi's storage conformance and example tests on each upgrade. I read its README and types only. I ran nothing.
- **Storage.** There is no PostgreSQL backend. If the VPS returns, choose SQLite on the VPS (single writer, which Pi supports) or write a custom backend against the conformance suite.
- **ACE's gains** come from agent and finance benchmarks. Transfer to a personal assistant with sparse feedback is unproven. Measure it with the flagged-trace evals.
- **The OTel GenAI conventions** are Development status and moved to a new repository this year. Treat the attribute names as unstable.
- **Desktop-only gaps.** Inbound webhooks (messaging channels, Gmail push) need a reachable endpoint. Desktop-only implies polling, socket-mode APIs or a relay, which is a later owner decision. Work also pauses whenever the laptop sleeps.
- **Interpretations.** "Desktop only" and "no existing-task board" are my readings (see top).

## 8. First proof

On a desktop, open a Rink and drop in a file. Ask for a revision that needs a Helper, then ask an unrelated question while it runs. Steer the Helper once. Approve one exact action. Kill the utilityProcess mid-tool, relaunch, and verify the result appears once and the trace shows the interruption. Sleep the machine mid-run (in a Tart VM), wake it, and confirm the trace explains the pause. Flag the run and replay it as an eval case after editing one skill. Use a real model throughout.
