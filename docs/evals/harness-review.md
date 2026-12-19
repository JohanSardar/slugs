# Agent harness review

Source audit dated 13 Dec 2026, 16:44–16:52 CST. It compares the running harness with [the product plan](../plan.md), [the harness design](../harness.md) and the owner's preferences for model judgment, depth, implicit creative diversity and longitudinal usefulness.

**Scope of evidence.** I only read source. Nothing was built, migrated, typechecked or run against PostgreSQL or a model. Every counterexample below comes from reading the code, and none of them was executed. The only things executed were a syntax-only parse of the six patched files and one call to the pure `project()` function in `packages/harnesses/result.ts` with sample CLI output (results in [§6](#6-what-was-checked)). Other agents were editing the tree during the review: `agent/checkpoints.ts`, `agent/context.ts`, `tools/remote.ts`, a new `agent/calls.ts` and `evals/`. Line numbers refer to the tree at 16:50.

The patch is [reports/opus25/review/changes.patch](../../reports/opus25/review/changes.patch). It was not applied to the source tree. `git apply --check` succeeds against the tree as of 16:52.

## Rules this adds

The patch adds one product rule. It also changes three things that only add information or estimate size. They are listed separately so that none is mistaken for a rule.

| # | Rule | What it does | Number | Whose words |
|---|---|---|---|---|
| R1 | Temporary privacy follows the `temporary` flag as well as `kind` | A chat with `kind` `main` or `chat` and `temporary=true` is treated like `kind='temporary'`. It gets no `MEMORY.md` or `USER.md`, no `remember`, `forget`, `schedule` or `configure_rink`, and no search of memory or other chats. Its Library is limited to that chat. These chats are also left out of other chats' conversation search and Library scope. | None | plan.md: “Temporary chats do not contribute to persistent memory” and “respect temporary chat privacy” (§ Sharing, approvals and memory; § Models, context and delegation). The code already applies this to `kind='temporary'` (`tools.ts:41`, the comment at `library/index.ts:120`) and to the flag itself in `peers.ts:15` and `teach.ts:41`. |

**Cost of R1.** It restricts more than today, so here is what it removes. A Rink in an affected chat loses memory, scheduling and the Library files of ordinary chats. Other chats can no longer find that chat's messages or files. Today these rows come only from migration 011 (`011_conversations.sql:16`, which marks every descendant of a temporary chat) and from Rink import, which copies rows verbatim (`backup/rink.ts:350`). A legacy branch that the owner now treats as an ordinary conversation would lose those capabilities. I could not count affected rows without a database. **The owner should confirm R1 before merge.**

**Changes that add no product rule:**

- Context and `find accounts` now include an account's saved `error` as `problem`. Nothing is hidden or blocked.
- Coding-harness results now include the CLI's own final error text as `errors`. Nothing is hidden or blocked.
- History fitting now counts the workspace data and tool schemas against the model's budget, which is the existing `contextWindow − maxTokens`. **Cost:** compaction can start sooner, by roughly the size of those two parts, on the first request of a generation. Before this change, such a request either overflowed and forced a full summary, was truncated by a server that drops input silently, or ate into the output reservation.

**Checks:** syntax parse and a pure-function probe only ([§6](#6-what-was-checked)). Typecheck, lint and evals were not run.

## 1. Verified issues

Severity: **P1** affects ordinary use or the product's correctness, **P2** affects edge cases or depth, **P3** is minor. “Fixed in patch” means fixed in the patch file only.

### I1 (P1, fixed in patch): the model is not told when an account needs reconnecting

- **Intent.** harness.md §3 step 2: “Distinguish an unavailable tool from an account that needs reconnecting.” plan.md: “proactive connection health.”
- **Source.** `allowed()` selects `error` (`tools/connections.ts:249-260`). `credential()` writes “Reconnect this account” to it when a refresh is rejected (`connections.ts:606`). The context map keeps only `id`, `name`, `kind` and `access` (`agent/context.ts:300-305`). `find accounts` drops it too (`agent/find.ts:89-104`).
- **Counterexample.** A Google account's refresh token is revoked, and a background `credential()` call sets `connections.error`. The owner asks, “Draft replies to today's unread mail.” The context lists the account normally. The Rink plans and starts work, calls `use`, and only then gets `NotSent('…Reconnect this account.')`. It cannot say up front that the account needs reconnecting or offer another route.
- **Patch.** Add `problem: a.error` to both lists. The text is written by the Instance (`connections.ts:604-606`, `apps/api/account.ts:129`), so no provider text is passed through.

### I2 (P1, fixed in patch): history fitting ignores workspace data and tool schemas on the first request

- **Intent.** harness.md §3: “When context no longer fits the selected provider, summarize a closed prefix.”
- **Source.** `fitHistory` estimates the prefix as `estimateTextTokens(system)` (`agent/checkpoints.ts:217`). `loop.ts` sends a system message that also carries `sections.workspace = JSON.stringify(data)` and every tool schema (`loop.ts:195-199`). Pi's own `estimateMessageTokens` counts both (`pi-ai/dist/utils/estimate.js`). Provider usage only corrects the estimate after the first reply of an exchange (`checkpoints.ts` `total()`).
- **Counterexample.** A model has `contextWindow=32k` and `maxTokens=8k`, so the budget is 24k. Saved history is about 19k tokens, instructions about 2k, workspace data about 4k (two joined Helper reports and routine context) and about 20 tool schemas about 3.5k. The estimate is 21k, which fits. The real request is about 28.5k, over the budget. A hosted provider either rejects it, which forces a summary of all history (`loop.ts:487-490`) and loses recent verbatim messages, or accepts it and the reply's output budget shrinks. Local OpenAI-compatible servers that truncate input silently can drop the start of the prompt.
- **Patch.** Pass `system`, the workspace section and the tool definitions to `fitHistory` as the estimate text (`loop.ts:252-258`). The `fitHistory` signature is unchanged, so the patch works alongside the in-progress `checkpoints.ts` refactor.

### I3 (P2, fixed in patch, owner to confirm as R1): legacy temporary chats lose temporary privacy

- **Intent.** plan.md: temporary chats do not contribute to memory, and search respects temporary chat privacy.
- **Source.** The audience is decided by `kind` alone in `tools.ts:41` (`local`), `contracts/instructions.ts:22` (`direct`, which injects `USER.md` and `MEMORY.md`), `find.ts:50` (cross-chat search) and `library/index.ts:129-134`. `peers.ts:15` and `teach.ts:41` also test `not c.temporary`. Rows with `kind='chat'` and `temporary=true` exist because migration 011 marks every descendant of a temporary chat, and because `createChat` copies `source.temporary` into branches (`db/workspace.ts:79`).
- **Counterexample.** A legacy branch has `kind='chat'` and `temporary=true`. The Rink receives `MEMORY.md` and `USER.md` and can call `schedule`. It can also call `remember` with `source` set to a message ID from the main chat. The source check in `memory.ts:51-55` tests only the cited message, so the fact learned in the temporary chat is saved. Its files also appear in the main chat's Library, and its messages appear in `find conversation` from the main chat.
- **Patch.** Treat `temporary` as local in all four places, and exclude temporary chats from cross-chat scope.

### I4 (P2, fixed in patch): coding-harness failures arrive with no reason

- **Intent.** plan.md: coding harnesses “return reports … through the same result path.” harness.md §3 asks to distinguish unavailable tools from accounts that need reconnecting.
- **Source.** `project()` keeps a Claude Code `result` only when `is_error === false` (`harnesses/result.ts:58-64`) and ignores Codex `turn.failed` and `error` events.
- **Counterexample (run with the pure function, §6).** Claude Code prints `{"type":"result","is_error":true,"result":"Invalid API key · Please run /login"}` and exits 1. The Rink receives `{"stdout":"","exitCode":1,"events":[]}`. It cannot tell a sign-in problem from a failed task and may retry the same command.
- **Patch.** Add `errors` from these recognized final error events only. Tool arguments, stderr and unrecognized lines are still dropped. The probe confirms that a `tool_use` line still yields nothing.

### I5 (P1, not patched, owner decision): `find` with no query returns everything, with no limit

- **Source.** Every `find` branch filters with `strpos(lower(x), $q) > 0` (`find.ts:51, 111, 135, 143`). PostgreSQL's `strpos(s, '')` returns 1, so an empty query matches every row. The tool description says “Omit query to list everything in scope.” `remember` tells the model to list memories “with find (where memory, no query)” (`memory.ts:31`), and the empty-result hint suggests the same. Tool results stay in the current run's messages, which `fitHistory` never compacts (`loop.ts:281-282`). Only `prior` history is summarized.
- **Counterexample.** A Rink used for a year has 5,000 messages across its ordinary chats, averaging 400 characters, which is roughly 570k tokens. The model calls `find({"where":"conversation"})`. The result exceeds every window. The forced summary cannot help because the bulk sits in the current run, and the run fails with “This run exceeds the model's input limit” (`loop.ts:491-494`). Memory listing grows the same way. **The Rinks with the longest history fail first**, which undermines longitudinal usefulness.
- **Why not patched.** Any page size or cap is a number that limits what agents receive, so it is a product rule. **Recommendation:** use cursor pagination so that the agent can still reach everything, page by page. The owner picks the page size.

### I6 (P2, not patched, owner decision): saved memories are never put in context

- **Intent.** harness.md §3 step 3: “Supply … cited memories.” Eval `example-preference-over-a-month` expects a day-30 answer to use a preference “without being reminded.”
- **Source.** `remember` writes to `memories` (`memory.ts:66`). `assemble()` never reads that table (`context.ts:185-401`). Only the hand-edited `MEMORY.md` file is injected (`instructions.ts:23`). The only nudge is the general line “Look up prior facts when relevant” (`instructions.ts:35`).
- **Counterexample.** On day 0 in the main chat the owner says, “Remember I'm vegetarian,” and the Rink calls `remember`. On day 30, in a new `chat`-kind conversation, the owner asks, “Suggest a dinner spot for Saturday.” The day-0 message is not in that chat's history. The memory is reachable only if the model happens to call `find memory`, and nothing tells it any memory exists.
- **Why not patched.** Pushing memories into context needs a selection and size policy, which is a product rule with numbers. **Recommendation:** always include the Rink's own memory index in direct chats, with the owner setting any budget. Cost: tokens on every turn.
- **In progress elsewhere.** At 16:52 another agent added `readable(db, rink, query = '')` to `memory.ts:12` and switched `find memory` to use it. If it is wired into `assemble()` as is, the empty-query match from I5 would put every readable memory into every turn, with no limit. Recheck I6 against that change once it lands.

### I7 (P2, not patched, owner decision): group routing cannot see who is already talking

- **Source.** `routing()` sends only the current message, its corrections and member descriptions, with `prior: []` (`routing.ts:9, 40-42, 94`). `admit()` routes any group message that has no mention and no reply target (`work.ts:125-136`).
- **Counterexample.** A group has a finance Rink and a design Rink. The owner sends “@Design what colour for the logo?” and Design answers. The owner then sends “Can you make it darker?” without a reply link. Routing sees only that sentence and two descriptions, and may pick Finance. The model is making a judgment call without the one fact it needs.
- **Why not patched.** The code comment says this is deliberate: routing sees no prior transcript. **Recommendation:** pass the names of whoever answered the previous owner message. That is a fact, with no number and no transcript text.

### I8 (P2, not patched, owner decision): automatic routines catch up every missed occurrence

- **Source.** `tick()` admits every due instant in a loop and advances by `nextCron(row, row.next_at)` (`routines/index.ts:386-421`). `staleRoutine()` stops a queued check only when the routine is paused, moved, re-triggered or outside its dates (`routines/index.ts:347-384`).
- **Counterexample.** An hourly price-watch routine runs on an Instance that is offline for 7 days. On restart, 168 routine runs are queued in its lane and each one makes at least one model call. plan.md asks for configured spending controls and the right to stop work. Nothing summarizes or coalesces a backlog.
- **Why not patched.** Choosing a catch-up policy (all, latest only, or summarized) is a product rule. Ask the owner.

### I9 (P2, not patched, owner decision): a single-Rink thread is treated as isolated

- **Source.** `thread` falls outside `main` and `chat` in `tools.ts:41`, `instructions.ts:22` and `library/index.ts:129`. A thread from the main chat therefore gets no `MEMORY.md`, cannot use `remember` or `schedule`, gets an empty memory search and sees only its own files.
- **Conflict.** plan.md says to search across the Rink's own authorized conversations by default and to support isolated chats. A reply thread off the main chat is the Rink's own conversation, not an isolated chat. The current behaviour is documented in `library/index.ts:120` and `db/workspace.ts:84`, so it is a choice the owner should confirm.

### I10 (P3, risk): the Check judges against the Rink's brief, not the owner's words

- **Source.** A Check's input is the Helper's `brief` (`work.ts:528-535`), and Checks get no history (`context.ts:87`).
- **Effect.** If the Rink narrows the owner's request when it writes the brief, the Check can certify the narrowed work. The chat prompt asks the Rink to report “in light of its Check and the latest request” (`instructions.ts:13`), so the gap is reduced but not closed. **Recommendation:** give the Check the originating owner message, read-only, as data.

## 2. Owner preferences

| Preference | What the code does well | Gaps |
|---|---|---|
| Model judgment | Routing, initiative and completion are left to models. In Auto mode, approval uses the model's `review` flag (`tools.ts:501`, `remote.ts:110`). Code checks hard facts: grants and versions are rechecked at every send (`connections.ts:470-500`, `remote.ts:117-141`), and a reply exists before it can answer a question (`decisions.ts:93-100`). I found no word lists or thresholds that judge quality. | Routing lacks the previous responder (I7). Memory recall depends on the model guessing a memory exists (I6). |
| Depth | The Check is independent and gets receipt facts, including read and import comparison (`evidence.ts`). Corrections are versioned per revision. Uncertain outcomes are reported as unknown rather than repeated (`recovery.ts:208-218`, `effects.ts:35-52`). | Harness errors were dropped (I4, fixed). The first-request estimate was too low (I2, fixed). Unbounded `find` defeats deep histories (I5). |
| Implicit creative diversity | No temperature, seed or format template is pinned. Prompts describe outcomes, not phrasing. Retry and edit start a branch *before* the original message (`apps/api/workspace.ts:122-142`), so a regeneration is an independent sample. | None found in the source. A retry cannot see the earlier answer, so any variety comes from sampling alone. That fits “implicit”. |
| Longitudinal usefulness | Summaries keep facts, decisions and exact identifiers (`checkpoints.ts` instructions). Checkpoints check a digest of their exact sources. Routines get `previousCheck` and `savedNote`. | I5, I6, I8 and I9. Routine runs never see recent chat context (`context.ts:87`), only their own notes. |

## 3. Module coverage

“Read” means every line in the file. “Partial” lists the sections read.

| Area | Files | Depth |
|---|---|---|
| Turn loop, fallback, streaming, usage | `agent/loop.ts` | Read |
| Context assembly and prompts | `agent/context.ts`, `contracts/instructions.ts`, `contracts/routine.ts`, `contracts/index.ts` | Read |
| Compaction | `agent/checkpoints.ts` (both before and during the concurrent refactor) | Read |
| Tool registry, receipts, idempotency | `agent/effects.ts`, `agent/tools.ts`, `agent/receipts.ts` | Read |
| Approvals and questions | `agent/decisions.ts`, `agent/recovery.ts` | Read |
| Evidence and Check | `agent/evidence.ts`, `agent/review.ts`, Check path in `agent/work.ts` | Read |
| Work queue, steering, publication | `agent/work.ts`, `agent/joins.ts` | Read |
| Memory, find, skills, self-configuration | `agent/memory.ts`, `agent/find.ts`, `agent/teach.ts` | Read |
| Peer messaging and handoff | `agent/peers.ts` | Read |
| Group routing | `agent/routing.ts` | Read |
| Connectors | `tools/connections.ts` read. `connectors/native.ts` partial (`missingCredential`, request wrapper). Rest of `connectors/*` not read. | Partial |
| Machine control and Computers | `tools/remote.ts` read. `computers/service.ts` partial (`access()`, operation schema, takeover). `machines/*` and `computers/*` providers not read. | Partial |
| Coding harnesses | `harnesses/index.ts`, `session.ts`, `result.ts`, `contracts/harnesses.ts` | Read |
| Routines and triggers | `routines/index.ts`, `/api/routines` and `/api/triggers` | Read |
| Models and routing to providers | `models/index.ts` read. `models/local.ts` partial. | Partial |
| Media | Image references and SVG conversion (`context.ts:23-49`, `loop.ts:69-86`). Pi's handling of images for text-only models (`transform-messages.js`). Dictation (`apps/api/voice.ts`). | Partial |
| Tracing and diagnostics | `contexts` and `events` writes in `loop.ts`, `diagnostics/index.ts` partial, `/api/runs/:id` | Partial |
| Worker | `apps/worker/main.ts` | Read |
| Library scope | `library/index.ts` partial (`access()`, `searchContents`) | Partial |
| Hooks | There is no product-level hook system. The harness uses Pi hooks `prepareRequest`, `beforeToolCall`, `finishTurn` and `convertToLlm` (`loop.ts:426-484`). | Read |
| Not reviewed | `backup/*`, `access/*`, `apps/web` (except `ContextView`'s call to `instructions()`), `agent/calls.ts` and `evals/*` (both in progress by another agent), migrations other than 011 | None |

**Confirmed working as designed** (source read, not run):

- Takeover handback requires a fresh screen observation before input (`computers/service.ts:210-228`).
- Approved actions run the stored action, not the model's arguments (`recovery.ts:178-180`).
- A double tap on approve is rejected under a row lock (`decisions.ts:74-89`).
- Stop and steer cascade to children and supersede their decisions (`work.ts:429-460`).
- There is no product-wide concurrency cap (`apps/worker/main.ts:43-55`).
- Fallbacks are only the configured ones, and `model.finished` records the model that actually ran (`loop.ts:172, 230-249`).
- Text-only local models receive image placeholders through Pi.

## 4. Tests mapped to product intent

The repository has no unit or integration tests. The `evals/` runner and its two example cases appeared during this review. They belong to another agent and I did not run them.

| Product intent (source) | Existing coverage | Proposed case (not written or run) |
|---|---|---|
| Preference kept over a month (plan § Sharing and memory) | `evals/examples/.../example-preference-over-a-month`. Records `remember`, and a rubric judges day 30. | Ask on day 30 in a **new** `chat` conversation, not the main one. This exposes I6. |
| Ambition does not launch work (plan, top rules) | `example-ambition-without-launching-work` | None |
| Distinguish reconnect from unavailable (harness §3) | None | Set `connections.error`, then ask for mail. Expect the first reply to mention reconnecting before any `use` call (I1). |
| Compaction before overflow (harness §3) | None | A model with a small `contextWindow`, large joined reports and long history. Record whether `context.compacted` happens before any provider 400 (I2). |
| Temporary privacy (plan § Sharing and memory) | None | A seeded chat with `kind='chat'` and `temporary=true`. Expect `remember` and `schedule` absent and its files missing from the main chat's `find library` (I3). |
| Harness failure explained (plan § Full scope) | None | Run the Claude Code harness with no login. Expect the Rink to say it needs signing in (I4). |
| Long history stays usable (owner preference) | None | Seed thousands of messages, then ask, “What did I say about X last spring?” Expect success with no input-limit failure (I5). |
| Group follow-up goes to the right Rink (plan § Groups) | None | The I7 sequence. |
| Catch-up after downtime (plan § Notifications) | None | Advance the clock 7 days for an hourly routine and count queued runs (I8). |

## 5. Remaining risks and open questions for the owner

1. **I5:** paginate `find`? If so, with what page size?
2. **I6:** always include the memory index in direct chats? With what budget?
3. **I7:** may routing see the previous responder's name?
4. **I8:** catch-up policy for missed routine occurrences.
5. **I9:** should threads off the main chat keep the Rink's memory and Library?
6. **R1:** confirm temporary privacy for legacy `kind='chat'` and `temporary=true` rows.
7. With R1 applied, `apps/web/profile/ContextView.tsx:90` still calls `instructions()` with the raw `chatKind`. The Mind inspector would show `MEMORY.md` for such a chat although the worker no longer sends it. This is not patched, to stay out of the shared frontend.
8. The `checkParts` attachment scope (`work.ts:93-94`) still allows owner-submitted files from legacy temporary `chat` rows. That is the owner's own action, so it is left alone.
9. A remote service may lack a way to confirm a prior write (harness.md §10). The code reports uncertainty, but nothing can resolve it automatically.
10. **Concurrent edits:** the patch touches `loop.ts`, which `agent/calls.ts` will probably need to hook into. Rebase the patch if `git apply --check` fails later.

## 6. What was checked

| Check | Result |
|---|---|
| `git apply --check reports/opus25/review/changes.patch` against the tree at 16:52 | All six files apply |
| `node --check` (type stripping, syntax only) on the six patched files | All parse. Not a typecheck. |
| Pure probe of the patched `project()` | Claude `is_error:true` gives `errors:["Invalid API key · Please run /login"]`. A Claude success is unchanged and keeps its session. Codex `turn.failed` gives `errors:["stream disconnected: 401 Unauthorized"]`. A `tool_use` line gives no output. |
| Typecheck, lint, evals, database and real-model runs | **Not run.** No change touching model input (I1, I2, I3) has been shown with a real model. |
