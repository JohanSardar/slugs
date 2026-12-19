# Harness design history

Historical proposals below use the former Task model. The [current harness](../harness.md#4-main-flows) tracks parallel work directly from messages and triggers.

**Rules this adds** — None. Condensed proposals and review notes, 2026-12-11. The [current proposal](../harness.md) incorporates the source checks.

## Design A

TypeScript API and worker with pure domain transitions, PostgreSQL work queues and replayable events. Separate each Rink/thread and Helper. Commit inputs, effects and next work atomically with an expected version. Use Pi core's runAgentLoop with an awaited event sink and finishTurn boundaries. Persist complete requests, check current grants in adapters and return handles for long operations. Restore calls in order from receipts. Link an independent Check to the current revision and publish per result. Build from storage through file tools and then Machine adapters.

## Design B

Hono API and separate Node runner on one VPS with SQLite WAL, a numbered event stream served over SSE and content-addressed files. Use Pi coding AgentSession and JSONL for model context. Reopen the file and follow up after a crash. Use steer for corrections. Initial proposal routed questions into Needs you and published results once per Task and Run. Docker Computer behind a provider interface. Build from storage through API and Pi to Computer and Check.

## Cross-review and revisions

A accepted resumable SSE and SQLite viability, but identified a crash window between JSONL and database writes. Steering alone can lose input on restart. A Task and Run may produce several distinct files. A revised the design to check the exact file versions at publication and keep all pending answers in the transactional store.

B questioned the operational cost of PostgreSQL on one host and the loss of SDK-managed compaction. B adopted leases with ownership generations, persistent receipts and request revisions, and routed questions through the Rink. B retained SQLite and JSONL. The objection that finishTurn was unavailable was resolved against [Pi core source](../harness-research.md). Using its exported loop does not require copying it.

## Resolution and final review

The settlement recommended Pi core with a single transactional store, Hono and SQLite WAL for one VPS, and a publication key per Task revision. SQLite is viable. The final proposal keeps the existing PostgreSQL choice because the Instance already uses it. Switching or maintaining two adapters would add work. A recurring Task can produce multiple Runs under the same revision, so publication includes Run and logical delivery identity. A manifest can reference multiple files. Only the Rink turns an unresolved Helper question into a question for the person.
