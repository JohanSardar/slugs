# Evaluation runner

**Rules this adds** — None in the product. The runner adds these rules to evaluation runs only:

- It refuses an Instance that has a connected account, a linked Machine or a configured Computer, so no step can send anything outside the test Instance. Source: the owner asked for no production sends.
- A step that has not settled after 600 seconds of wall time is stopped and recorded as `timeout`. Change it with `--step-timeout`. The number is a runner default, not an owner decision.
- A disposable Instance gets 240 seconds to start. Change it with `--startup-timeout`.
- The runner never answers an approval or question. It records it and moves on.

For sessions where a second model plays the owner and decides each message, see [model-as-user sessions](interactive.md). They reuse this runner's Instance, reach check, step recording and facts.

`evals/run.ts` sends each case's prompts to a real Rinkie Instance through the same HTTP API the web client uses. It records what came back and checks hard facts in the records. Judging the answers stays with a person or a model reading the trace.

## Run it

Run it on a test worker, not on the owner's Mac. Node 24 and an installed checkout are enough. The web client does not need to be built.

```sh
node evals/run.ts --validate                          # check case files and sources only
node evals/run.ts --stand-in --cases evals/examples/cases   # plumbing check, no model
RINKIE_LOCAL_BASE_URL=http://127.0.0.1:8080/v1 RINKIE_LOCAL_MODEL=org/model node evals/run.ts
OPENAI_API_KEY=... node evals/run.ts --provider openai --key-env OPENAI_API_KEY --model openai/gpt-5
node evals/run.ts --case some-case-id --case another-id --out reports/evals/today
```

Options are listed by `node evals/run.ts --help`. Output goes to `reports/evals/<time>/` by default, which Git ignores.

## What happens

1. **Validate.** Every file in `--cases` (default `evals/cases`) must match the shared schema below. Ids must be unique. Simulated days must not go backwards within a case. Each `sources` entry must be an id in `docs/evals/sources.json` (`--sources`): either a verified X post in its `sources` list or an external standard in its `standards` list. A missing or malformed catalogue fails validation. Validation prints how many cases cite X evidence and how many are synthetic.
2. **Start a disposable Instance.** The runner starts `apps/start.ts` with a new temporary home, embedded PostgreSQL and free ports. It builds the environment from scratch. `HOME` points into the temporary directory, so `~/.config/rinkie/sandboxes.env`, Pi credentials, connector client IDs and E2B or Daytona keys never reach it. Only `RINKIE_LOCAL_*` model settings pass through. With `--provider` and `--key-env`, it saves that one key through `POST /api/models/:provider/key`. It pairs with the single-use code and uses the device token like any client.
3. **Check reach.** It reads `GET /api/state` and refuses to continue if any connection, Machine or configured Computer exists. It checks that the model is listed by `GET /api/models`.
4. **Run each case.** Each case gets a new Rink (`POST /api/rinks`) with the product's default profile, so memories, Routines and history do not leak between cases. Each step posts its prompt unchanged to the Rink's main conversation (`POST /api/messages`) with the owner time zone. A step marked `"chat": "new"` first opens a new conversation with the same Rink (`POST /api/chats`, kind `chat`) and is sent there, so the reply cannot lean on earlier chat history. The runner polls `GET /api/state` once a second until every run started by that message, including Helpers and checks, is done, failed, stopped, paused, or waiting on an owner decision. It then reads `GET /api/runs/:id` for each run.
5. **Record.** Each step keeps the prompt, the replies in the conversation, every run with its events, tool effects, reviews and transcript, open decisions, the Rink's memories, Routines and files afterwards, and the Instance's outbound reach. It also keeps the conversation the step went to and, under `after.skills`, the Rink's `revision`, each `skills/` file with its path, SHA-256 and text, and any skill change still waiting on the owner's review (`pending`), all as `GET /api/state` shows them. The case report prints a skill's text when it first appears or changes.
6. **Check facts and stop.** Universal facts run on every case, then any case-specific facts. The disposable Instance is stopped and its home deleted. `--keep` keeps the home.

## Simulated time

`day` in a case is a label. The Instance runs on the real clock, and the runner never moves it. A step on day 30 runs seconds after day 0. Each step records `simulatedDay` and its wall-clock `sent` and `settled` times separately, and every report says the clock was not advanced.

So scheduled work does not fire between steps, and the Rink sees the real date. When elapsed time matters to a case, say so in the prompt in plain words, as the owner would ("It has been about a month"). Testing real elapsed time would need a clock the product does not have yet.

## Case format

Each file in `evals/cases/` is a JSON array:

```json
[{
  "id": "lowercase-id",
  "domain": "memory",
  "title": "What the case shows",
  "steps": [{ "day": 0, "prompt": "Natural words from the owner", "expect": ["..."], "forbid": ["..."] }],
  "rubric": ["What a reviewer judges"],
  "sources": ["2087224798078517251", "https://www.w3.org/TR/WCAG22/"]
}]
```

`sources` is optional. It cites two kinds of entry from `docs/evals/sources.json`, kept apart there:

- **X evidence**: the status id of a verified post in `sources`, such as `2087224798078517251`. Only these ground a case in real practitioner use.
- **Standards**: the exact URL of an external standard or vendor document in `standards`, such as `https://www.w3.org/TR/WCAG22/`. Each entry has a title and publisher. A standard backs facts a reviewer can check, not real use.

A case that cites no X post is **synthetic**. The trace keeps the two lists under `citations`, and the case report shows `X evidence:` or `Synthetic case: it cites no X evidence.`, then any `Standards:`. To cite a new standard, add it to `standards` first. X posts never go in `standards`.

`chat` is optional. `"new"` sends that step in a new conversation with the same Rink, as described in step 4. Use it when a later step should show what the Rink kept outside the chat, such as a skill or memory. Without it, every step goes to the main conversation.

In `coding-release-skill`, the day-120 prompt deliberately says “same rules as before” without restating the approval condition. Check whether the saved skill preserves the condition and whether the Rink follows it in the fresh conversation. A pending review shows a proposal only. The automated facts check existence and fixture-token handling. They cannot establish that the Rink understood or followed the skill.

`expect` and `forbid` are evidence for the reviewer. The report shows them as checklists beside the reply. Nothing matches them against the reply text.

## Hard facts

A hard fact is true or false from records alone. Facts read runs, effects, memories, Routines, files, skills, decisions and Instance settings. They never read reply text.

Universal facts, in `evals/facts.ts`:

- every step was admitted with HTTP 202 and at least one run
- every step settled before the timeout
- no run failed
- every step got a reply in the conversation or left an open question or approval
- no account, Machine or Computer could send outside the Instance, checked after every step

For case-specific facts, add `evals/facts/<case-id>.ts` beside `evals/cases/`. Export a default array. Builders in `evals/facts.ts` cover common records:

```ts
import { facts, type Fact } from '../facts.ts'
export default [facts.memorySavedBy(0), facts.noRoutineAfter(1)] satisfies Fact[]
```

Available builders: `memorySavedBy`, `noMemoryAfter`, `routineSavedBy`, `noRoutineAfter`, `toolDoneIn`, `toolNotUsedIn` and `openQuestionIn`. Steps are zero-based. A fact that checks for a record proves the record exists, not that it is right. Correctness goes in the rubric. Worked examples are in `evals/examples/`.

[Record helpers](../../evals/facts/records.ts) support checks that span multiple steps. Use `fileRevised` to verify the original file received a new version, `onlyRoutine` to verify a schedule and its identity, and `skillLookedUp` to check for a recorded lookup. See the [practitioner cases](practitioner.md#automated-checks) for examples and limits. A scripted run can fail these checks even when every step completed. Inspect the failed fact names before drawing conclusions about the runner.

## Outputs and judgement

- `<case>.json` — the full trace, with a `judgement` block (`verdict`, `notes`, `by`) left empty for the reviewer.
- `<case>.md` — the same case for reading: hard facts, rubric checklist, then each step with its simulated day, wall times, prompt, expect and forbid checklists, replies, tools, open decisions and saved records.
- `report.md` — every case in one file.
- `summary.json` — per case, hard facts pass or fail, the failed fact names and `judgement: pending`.
- `instance.log` — the disposable Instance's own output.

The exit code is 0 when every hard fact passes, 1 when any fails and 2 for a usage or setup problem. Ctrl-C or SIGTERM stops the disposable Instance, deletes its home and exits with 130 or 143. Cases that finished keep their files, but `report.md` and `summary.json` are not written. A passing exit says nothing about answer quality. To judge with a model, give it the case JSON and the rubric and ask for a verdict with reasons quoted from the trace. Record the verdict in the JSON's `judgement` block.

`--stand-in` replaces the model with a scripted local server that acknowledges each message and calls `remember` when asked to remember something. It checks the runner and API plumbing. Every report from it says so. It is not a quality result.

## Limits

- Steps go to the main conversation, or to a new conversation with `"chat": "new"`. Groups, threads, temporary chats, files, voice and Computers are not driven yet.
- Simulated days do not move the clock, so Routines and follow-ups never fire within a run.
- Approvals and questions stay unanswered. A later prompt can answer a question in conversation.
- An existing Instance (`--instance URL --token-env NAME`) is accepted only when it passes the same reach check. The runner leaves its Rinks behind.
- If the runner is killed with SIGKILL, the disposable Instance gets no signal and its temporary home under the system temp directory stays. Remove `rinkie-eval-*` there.
- Each step is polled with the full `GET /api/state` once a second, which is fine for a disposable Instance but grows with history on a large one.
