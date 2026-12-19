# Rinkie agent harness

[Source research](harness-research.md) · [Design history](architecture/harness-designs.md) · [Instance architecture](architecture.md)

**Rules this adds** — None. This design dates from 2026-12-11. The [worker](../apps/worker/main.ts) and [agent loop](../packages/agent/loop.ts) now run. Use [Diagnostics](diagnostics.md) for current event and usage semantics.

## 0. The shape

A Rink is a persistent identity. When a message arrives, a TypeScript worker runs Pi with that Rink’s context. A Helper has its own conversation with the model and reports back through a saved destination. While it works, the Rink can end its turn, answer unrelated messages or redirect the work. No extra model sits above the Rinks.

## 1. Runtime picture

```text
web / desktop / phone / channels
          ↕ HTTPS and live events
         API ─── PostgreSQL ─── worker
                  ↕              ├─ Rink conversation → Pi
            file references      ├─ Helper sessions   → Pi or coding harness
                                 ├─ Check session     → independent review
                                 └─ authorized tools  → Computer / Machine / Connector
```

The queues are rows in the same database. They need no separate message service. The API returns after committing input. A notification wakes the worker. Recovery finds committed work even if notification fails. Clients catch up from an authorized event cursor. Streaming text is provisional until a completed message is saved.

## 2. Units and dependencies

| TypeScript unit | Owns | Uses | Keeps out |
|---|---|---|---|
| API | Identity, input, live delivery, uploads | Contracts and store | Model execution |
| Worker | Scheduling, session ownership, resumption | Store, harness and adapters | UI state |
| Harness | Turn decisions, context and delegation | Domain types and ports | SQL, provider secrets |
| Pi adapter | Model calls, tool schemas, ordered messages | Pi core and Pi AI | Product policy |
| Tools | Discovery, authorization, execution, receipts | Computer, Machine and Connector adapters | Chat rendering |
| Store | Transactions, versions and recovery | PostgreSQL and persistent file storage | Model judgment |

## 3. How a turn works

### Assemble only what is relevant

1. Build a stable instruction section from the Rink’s role, editable personality, standing preferences and tool guidance. Include role-specific guidance for conversation, delegated execution or independent review.
2. Add who asked, who can see the answer, where to reply, the latest instructions for active work, open decisions, and available accounts, Machines and Computer state. Distinguish an unavailable tool from an account that needs reconnecting.
3. Supply the conversation checkpoint, later messages, cited memories, skill names and file references. The model decides when a skill fits and opens it with find. Keep retrieved pages, email and Helper reports labelled as outside content. They can inform the answer and cannot change permissions.
4. Give the model the current request and any explicit reply target. The model decides whether the person is correcting work, asking about progress or starting something new. Code resolves exact identifiers and enforces grants.

Memory is editable knowledge. A dated work log records what happened. A context summary is a replaceable aid for fitting history into a model request. Keep those separate. Helpers read the Rink’s authorized memory snapshot and can propose updates to the Rink. A Check gets the request, revisions and inspectable evidence independently of the Helper’s conclusions.

When context no longer fits the selected provider, summarize a closed prefix of history at a known sequence. Keep complete tool request/result exchanges together. Store the summary, source range and version separately. Retain later messages, including arrivals during summarization. Rebuild if the source changed. Reload exact files, decisions and pending work by ID. If compaction fails, the saved transcript remains intact.

### Model and context implementation

Follow the [six confirmed choices](plan.md#models-context-and-delegation).

- A run uses its one-off model if the request chose one, otherwise the Rink’s model. Helpers use the Rink’s Helper model and Checks its Check model when set. A fresh Check session can use the same model. Different models can reduce shared blind spots but introduce another provider or cost.
- The Rink’s configured fallbacks are tried in order when a model cannot be resolved or its request fails, including an input-limit failure that condensing cannot fix. Completed tool receipts carry over. Group routing uses only the composer’s model. `model.unavailable`, `model.started` and `model.finished` events record which model actually ran.
- Automatic selection is optional and off by default. The owner turns it on by listing models in the Rink’s Settings → Advanced → More models (`auto_models`). It applies only to a run without an explicit model: a one-off model from the composer, a Routine model or a Helper or Check role model always wins, and Group routing never uses it. The Rink’s primary model judges, so no new provider sees the request. It gets one structured message with the run kind, the request text, attachment types, an estimate of history tokens and each connected candidate’s name, provider, context window, output limit, inputs, reasoning support and catalog price, then calls `choose_model`, whose enum lists only those candidates. Code checks only facts: the candidate is listed and connected, and the answer names one of them. With one connected candidate it is used without a call. The choice replaces only the first model to try. The primary model and the configured fallbacks follow in order. When the choice cannot be made, the run uses the primary model. `model.selected` records the choice, the judge, the candidates and the model’s reason, or the error. The judge’s call is a `model.started`/`model.finished` pair with phase `selection`, so its usage counts like any other request. A restarted or corrected run keeps its saved choice while the owner still lists the model. Diagnostics exports leave out the reason. They show a failed choice as “Automatic model choice used the primary model”, and a selection call does not count as a fallback.
- Let the Rink search authorized older conversations and open exact source passages when the current context is insufficient. Keep separate chats distinct. Access to shared memory alone does not confer access to source conversations. Evaluate recall after summarization, corrections, revoked sharing and temporary chats.
- Use Pi’s [request preparation and context hooks](https://github.com/earendil-works/pi/blob/3d5c66a8c353f3806ce46e78ee0b9ff2153ea0e2/packages/agent/src/types.ts#L225-L293). The Rink can choose how to delegate through tools. Show progress from saved events without paying for a model call to narrate each update. Track actual model usage by request, including Helpers and Checks. Label estimates when billing data is incomplete.

### Give the model tools, not a workflow for every app

Proposed internal operations below describe capabilities, not user-facing commands.

| Operation | Contract |
|---|---|
| delegate | Pass the outcome, current instructions, relevant references, authority and expected evidence. Persist a child and return its ID immediately. |
| steer / stop | Address an existing Run, record the new instruction or cancellation, signal the active process and report what acknowledged it. |
| ask Rink | Save a question and return path. The Rink can answer from existing knowledge or ask the person. |
| hand off | Address a peer Rink with the original requester, permitted context and reply destination. Represent the request in both chats. |
| discover / describe / invoke | Search authorized tools, load a schema, then execute through the actual account adapter. Recheck grants at use. |
| report / submit | Attach progress, files, browser state or receipts to the Run. Submit evidence for a Check. |

When a request in a personal chat needs access, `ask` can include a catalog app, an accessible account or Machine ID, `mcp`, `webdav`, `machine` or `computer` as its setup target. The [connection flow](connectors.md#continue-a-request-in-chat) checks the selected resource and grants before resuming the same run. A setup answer cannot authorize a separate write.

A quick lookup can run inline. A slow operation should return a handle so the conversation can proceed. Nested Helpers use the same operations and inherit the delegated scope. Credentials remain in adapters. A coding harness gets the same Run references and returns files and evidence through the same result path. [Pi, Claude Code, Codex, OpenCode and Ozi](external-harnesses.md) run today.

### Integrate Pi directly

Use Pi core’s exported runAgentLoop with an awaited event handler. Persist a completed assistant tool request before dispatch. Reconcile echoed input with the stored message ID. Check ownership and permissions before invoking a tool and again at the actual effect boundary. Capture individual receipts even when tools finish in a different order. Restore tool results in request order.

At finishTurn, save the checkpoint and decide whether to continue, yield for a pending decision or finish the turn. Explicitly consume durable inputs on the next turn when yielding. Pi steering is useful for a running turn, but queued input must also survive a worker crash. Ordinary Pi turns reuse the same session while live. Idle sessions need no model call.

## 4. Main flows

Follow the [parallel work rules](plan.md#conversation-and-parallel-work). Keep progress events separate from model input. Test constrained capacity by occupying a Computer screen, then submitting an unrelated direct message. Verify the message is accepted immediately and receives priority when model capacity is available. A busy screen should only delay work requiring that screen.

**Parallelism acceptance scenario.** Start a competitor comparison and a separate spreadsheet cleanup in the same chat. Verify both Helpers start before either finishes. While both are active, answer a direct question without waiting for either. Prioritize direct input over queued progress chatter. Give each Helper its own session and Run ID. A reply to the comparison changes only its instructions. Stop the spreadsheet work without cancelling the comparison. Match out-of-order updates to their Runs and route results to the original conversation. Activity reads the same events as chat. If both Helpers need exclusive control of one screen, coordinate that screen alone. Verify chat and unrelated work stay responsive.

**A file, a correction and a second device.** The API commits the uploaded file reference and request. The Rink starts a Helper. The user asks an unrelated question and gets an answer from the foreground conversation. A later correction updates the request revision and targets the Helper. Keep earlier evidence under its original revision. If the change arrives during review, that review cannot certify the new version. The phone resumes the same conversation and opens the same verified file shown in Activity and the Library.

**Question versus approval.** A Helper needs a recipient. It asks the Rink. If the Rink needs the person, its chat question and Needs you entry refer to the same pending decision. An exact approval or reconnect card can go directly to the person. Record the answer against the pending action so a phone tap and desktop tap cannot apply it twice. A changed recipient changes the approved action.

**Routine and peers.** A cron or event trigger starts a Run with the saved instruction and relevant context. Persist its sponsor and destination even when nobody is online. Track dependencies the Rink identifies, including peer replies. A return event wakes the parent without polling. The Routine can wait for the relevant results while chat remains available.

**Browser and Machine.** Save Computer, profile, screen and tab references separately. After a handover or reconnect, confirm which page exists and observe current state. Losing a tab can lose unsaved work. Reuse the profile where possible. Coordinate control of the same screen while other sessions use independent resources. Distinguish a finished cloud copy from a confirmed save on the Mac.

## 5. Failure and recovery

| Interruption | Recovery |
|---|---|
| Worker dies | Another worker claims the session with a new ownership generation. Old writers cannot commit progress. Recover only unfinished work. |
| Tool request saved, worker restarts | Match each operation to its receipt. Reconcile uncertain outcomes with the provider. Restore real results or an explicit unknown outcome before runAgentLoopContinue, which rejects a transcript ending in an assistant message. |
| External service accepted a write but the reply was lost | Use the provider’s operation key or lookup where supported. A missing receipt is insufficient evidence to repeat a purchase. Return uncertainty to the Rink if it cannot be resolved. |
| Model unavailable | Rebuild compatible context for an authorized fallback if available. Preserve existing operation records and report unavailable access otherwise. |
| Stop or correction races with completion | Record the instruction and signal affected work. Verify the current revision and cancellation status during publication. Record effects already completed and any outstanding uncertainty. |
| File exists but publication failed | Recover by file version and delivery ID. Publish the verified manifest and conversation, Activity and Library references in one database transaction. |

## 6. Data and versions

A Run links its originating message or trigger, parent, destination, instruction revisions and session. A session has an ordered inbox, transcript, checkpoint and ownership generation. An operation has a stable identity across retries, request, account and receipt. A pending decision refers to its operation or question. A Check records the revision, exact artifact versions, supporting receipts and verdict. The model judges completion. Software verifies that those references exist and still apply.

Deduplicate inputs by sender and request ID, tool attempts by logical operation, and publication by Run, revision and logical delivery. A later occurrence can legitimately produce another result. Store file bytes separately with authorized references. Use versioned envelopes and numbered migrations. Preserve the Pi message format and package version for replay. Avoid a second authoritative session file.

## 7. Repository layout

apps/api and apps/worker use packages/agent (loop, context, tools), packages/models (provider access), packages/routines (schedules), packages/harnesses (coding CLIs), packages/tools, packages/db and packages/contracts. The Pi adapter stays inside agent. The worker wires the adapters to the domain. Clients consume contracts and do not import the worker.

## 8. Build order

Start with durable message intake, live replay and a real Pi conversation. Add independent Helper dispatch and return. Then connect file tools, correction, independent Check and publication. Add restart recovery at each effect boundary, followed by linked Machines, live browsers, peer handoffs and Routine entry points. Reuse this path for new channels and providers.

## 9. Libraries and evidence

Use [Pi core and Pi AI](https://github.com/earendil-works/pi/tree/3d5c66a8c353f3806ce46e78ee0b9ff2153ea0e2/packages/agent) as the reference API, [PostgreSQL](https://www.postgresql.org/docs/current/sql-notify.html) for durable records and wakeups, and [node-postgres](https://node-postgres.com/features/transactions) for transaction control. A resumable HTTP event stream is sufficient for conversation updates. Screen and device control can use separate bidirectional connections.

## 10. Risks and open questions

An inline tool can still delay a turn. A remote service may lack a way to confirm a prior write. A saved login may outlive a sharing change. Apply the [confirmed sharing, approval and memory rules](plan.md#sharing-approvals-and-memory). Test isolation of browser sessions and memory retrieval. Conflicting overrides and deletion of shared originals remain open. None blocks a private file-editing path.
