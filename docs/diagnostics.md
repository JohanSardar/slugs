# Diagnostics

**Rules this adds**

- The diagnostics brief asks for private exports with allowed fields and no secrets or request bodies. The event list and trace export only the fields and types below. Model stops must be Pi stop reasons. Only HTTP status codes (integers 100–599) and the fixed causes `http` and `provider` can describe model errors.

The paired Owner can inspect usage, cost, timing, failures and recovery. Each group links to its runs in Activity. Diagnostics, each Rink's Usage and each run's Activity log sort every model call the same way. A call is billed when Pi marks the cost as the provider's total. It is estimated when it has a nonzero catalog amount. It is not priced when it reported tokens without a price. It has no usage reported when it recorded no tokens. Billed and estimated amounts are totaled separately. Titles and saved error text stay local. Nothing is sent to a telemetry service. Each summary and trace reads one database snapshot, including when several runs are active.

## Routes

| Route                                         | Returns                                                                                                                         |
| --------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------- |
| `GET /api/diagnostics`                        | Every event in sequence order as `{seq, v, created, kind, chat, run, data}`.                                                    |
| `GET /api/diagnostics/summary?zone=Area/City` | Totals, models, tools, causes and usage by day, work type and Rink. Days follow `zone` when PostgreSQL knows it, otherwise UTC. |
| `GET /api/diagnostics/trace`                  | The trace below as a JSON attachment.                                                                                           |

## Reading a run

Match model events by `run`, `generation`, `revision` and `attempt`. A worker claim starts a new generation. Each model request in that generation gets its own attempt, including history summaries and calls made after a tool, context rebuild or fallback. A model that could not be opened has no request. Fallback groups follow the models tried within one generation.

- `phase` identifies history summaries (`compaction`) and Group routing (`routing`). Each summary request, including each smaller retry after an input limit, gets its own start and finish. `overflow` records an input limit. Summaries do not stream into chat or emit `model.firstText`.
- Only `model.finished` contributes to usage totals. A separate `context.compacted` marks a saved checkpoint. Older checkpoints cannot establish the original request or price source and do not add to totals.
- `ms` measures time from dispatch through the response. `model.firstText` records the elapsed time at the first text delta. `firstTextMs` is null when no text arrived.
- The worker records the actual outcome even if a stop, pause, correction or peer permission change arrives first. A finish can follow the change. Completed summaries of closed history can be reused when source IDs, content and permissions still match. A worker crash leaves an unmatched start. A later generation cannot close it.
- `status` is the last HTTP status Pi reported. Earlier reported codes appear in order in `priorStatuses`. Some transports report none. On error, `http` means the reported status was outside 200–299. `provider` means Pi returned an error without a reported non-success status. The summary can still show these facts after a fallback or retry clears the run's error text.
- Match tools by `run`, `revision` and `call`. The summary uses the saved effect's elapsed time when available. If the transaction rolled back, Pi's tool result can still supply a duration. A receipt can also arrive after a stop without a transcript result. The summary counts each matched pair once.

Older records may lack these fields. Missing timings and status codes stay unknown.

## Trace format `rinkie.diagnostics.trace`, version 1

The trace lists its own allowed fields under `fields`.

| Collection    | Fields                                                                                           |
| ------------- | ------------------------------------------------------------------------------------------------ |
| `runs`        | id, kind, state, parent, root, rink, chat, model, effort, revision, generation, created, updated |
| `tools`       | run, revision, call, tool, state, started, finished                                              |
| `toolResults` | run, revision, seq, created, tool, call, error, ms                                               |
| `events`      | Same event list as `GET /api/diagnostics`                                                        |

| Event kind           | Allowed data                                                                                                                                |
| -------------------- | ------------------------------------------------------------------------------------------------------------------------------------------- |
| `model.started`      | generation, revision, attempt, phase, model, actual, provider, effort                                                                       |
| `model.firstText`    | generation, revision, attempt, ms                                                                                                           |
| `model.finished`     | generation, revision, attempt, phase, model, actual, provider, effort, stop, overflow, status, priorStatuses, cause, ms, firstTextMs, usage |
| `model.unavailable`  | generation, revision, phase, model                                                                                                          |
| `context.ready`      | generation, revision, phase, model, profile, history, checkpoint, tools, pi                                                                 |
| `tool.started`       | generation, revision, tool, call                                                                                                            |
| `tool.settled`       | generation, revision, tool, call, ok, ms                                                                                                    |
| `tool.error`         | generation, revision, tool, call, ms                                                                                                        |
| `tool.late`          | generation, revision, call                                                                                                                  |
| `decision.requested` | kind                                                                                                                                        |
| `run.*`              | revision, generation, kind, parent, root, source                                                                                            |

`usage` permits numeric input, output, cacheRead, cacheWrite, cacheWrite1h, reasoning, imageOutput and totalTokens. The reasoning field is a token count. Under `cost`, input, output, cacheRead, cacheWrite and total are numeric and totalFromProvider is boolean.

Other event kinds keep `{}`. The export excludes prompts and their digests, reasoning text, tool arguments and result content, request and response bodies, headers, credentials, provider response IDs, error messages and progress text.
