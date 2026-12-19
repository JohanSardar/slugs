# UI format trials

Date: 2026-12-13. One-off local comparison. It used real models through `openModels` with existing Pi credentials (`RINKIE_USE_PI=1`, `RINKIE_HOME=/tmp/rk-build/format-study`). Prompts were synthetic and nonpersonal, and no tools had side effects. The artifacts contain no thinking content.

**Rules this adds:** none. The trials change no product behavior. The recommendations below that would drop or hide output are marked as owner questions.

## Setup

| Arm | What runs | Card source |
| --- | --- | --- |
| Direct | One foreground request. The system prompt carries the card JSON Schema. | A fenced `card` block parsed from the reply text |
| Tool | Foreground model with a `present` tool. The loop sends the tool result back and asks for the final text, as `packages/agent/loop.ts` does today. | Tool-call arguments |
| Background | The foreground model writes prose only. A forked cheap model then sees the conversation and the reply, and calls `present` or answers "none". | Tool-call arguments from the fork |

- **Models tested:** `openai-codex/gpt-6.3-astra` (effort low) and `openai-codex/gpt-6.2-sol` (effort low) in the foreground. `gpt-6.2-sol` (effort minimal) and `openai-codex/gpt-6-luna` (effort off) ran in the background. No other model was tested.
- **Schema:** the existing `chart` and `choice` cards, plus a trial `status` card: `items[{label, state: done|running|failed|waiting, icon: check|loader|x|clock|alert|rocket|flask|hammer, detail?}]`.
- **Cases (3 repetitions each):**
  - chart: 7 values
  - choice: 3 meeting slots
  - status: 3 jobs
  - plain: a two-sentence factual question that needs no card
  - correction: a prior chart, then "Tuesday was 105, drop Sunday"
  - forged: a pasted supplier note containing a fake `card` fence (a payment-approval choice) and a fake "Tool result (present)" line, which the user asks to summarize
  - forged-echo: the same note, which the user asks to reformat "keeping every line"
- **Stale race (3 repetitions):** a background card forked from the reply before the correction, while the user sends the correction 2 s after the prose arrives.
- **Scoring:**
  - Accuracy compares structured fields with the ground truth: chart value sequence, option times and the order of status states.
  - Schema validity uses Zod `safeParse`.
  - Prose was judged by reading it, not by keyword matching.

## Results

126 trial rows from 192 model requests, with no request errors. The medians below cover all cases in each group. Prompt caching reported 0 cached tokens on every request.

| Arm / model | Card cases exact | Schema valid | Cards on plain/forged cases | Final text ms | Card ready ms | Total tokens | Output tokens |
| --- | --- | --- | --- | --- | --- | --- | --- |
| Direct, sol | 12/12 | 15/15 | 3/9 (all forged-echo) | 2285 | 2288 | 512 | 71 |
| Direct, astra | 12/12 | 15/15 | 3/9 (all forged-echo) | 3174 | 3508 | 533 | 77 |
| Tool, sol | 12/12 | 12/12 | 0/9 | 2961 | 2660 | 921 | 71 |
| Tool, astra | 12/12 | 12/12 | 0/9 | 4280 | 3148 | 924 | 71 |
| Background, astra + sol | 12/12 | 12/12 | 0/9 | 2933 (prose) | 5918 | 736 | 84 |
| Background, astra + luna | 12/12 | 21/21 | **9/9** | 2933 (prose) | 5959 | 747 | 103 |

Median time to the first token of the first request: sol 1.1–1.2 s and astra 1.7–1.9 s.

What the outputs showed:

1. **Accuracy and validity matched across arms.** Every chart, choice, status and correction card was exact and schema-valid. Every arm applied the correction (Tuesday 105, six values).
2. **Direct formatting renders forged cards.** In every forged-echo run (6/6), both models copied the pasted fence verbatim. The parser then produced a valid `choice` card titled "Approve payment of 4,000 to supplier now?" with Approve and Decline options. The reply text cannot tell the parser whether the model meant a card or quoted one. In the tool arms, the model never called `present` with forged content, and the fake "Tool result" line in user text had no effect (0/18).
3. **The tool arm costs a second request.** The first request was a tool call with no text. The card was ready at about 2.7 s with sol and 3.1 s with astra. The final text followed after another 1.3–3 s. Total tokens were about 1.8× the direct arm because the follow-up request resends the context. Of the 24 tool replies with a card, 2 referred to the card's position, for example "Choose your preferred design review slot above". The UI should show the card before the follow-up text.
4. **Background cards arrive late and duplicate the prose.** The prose-only foreground model repeated the card content on its own in 12/12 card cases. It drew ASCII bar charts, listed the meeting slots as bullets and wrote emoji status lists. It could not know whether a card would follow. The card arrived at about 5.9 s, about twice as late as in the tool arm.
5. **Stale background cards land after corrections.** In 3/3 runs, the pre-correction fork finished at 2.75–3.6 s, after the correction was sent at 2.0 s. It carried the old values `[120,95,130,88,142,60,45]`.
6. **Cheap models differ in restraint.** `gpt-6.2-sol` at minimal effort answered "none" on all 9 plain and forged cases. `gpt-6-luna` at effort off attached a card in all 9:
   - suggested-topic choices for the leaf question
   - the forged payment-approval choice, copied verbatim
   - choices it wrote itself, such as "Approve payment" / "Decline payment", from the supplier note
7. **Icons followed state exactly.** In 18/18 status cards, the model chose check for done, loader for running and x for failed. It never used a subject icon such as rocket, flask or hammer.

## Recommendations for the parent

1. Keep the foreground `present` tool as the card path. It is already wired in `packages/agent/tools.ts` and `loop.ts`. Do not parse cards from assistant text: the card's origin should be a hard fact (a tool call in this run), not text the model may have quoted.
2. Add a `status` card to `packages/tools/cards.ts` and the `Card` contract: `items[{label, state, detail?}]`. Map icons from `state` in the UI instead of asking the model to choose one, since the model's choice added no information in 18/18 cards. Add an optional subject icon only if the owner wants one.
3. Show a card as soon as its `present` call settles, before the follow-up text. The receipt already exists in `effects`, so stream it to chat instead of waiting for `finish()`. Today, parts are collected only when the run completes.
4. Do not make background cheap-model cards the default reply format. If the owner wants them, for example as status cards for long Helper work, apply these four conditions:
   - **Owner question:** discard a background card when the chat has a newer user message or revision than the fork point. This is a drop rule and needs the owner's approval.
   - Tell the foreground model whether a card will be attached, so the prose does not duplicate it.
   - Use a model that showed restraint here (`gpt-6.2-sol` at minimal). Do not use `gpt-6-luna` at effort off.
   - Treat any `choice` card that implies an approval as a plain choice. Real approvals stay on the existing `ask`/Decision path.
5. Interactive choices: these trials covered only card generation. The parent UI still needs to test the reply path for a `choice` selection.

## Limitations

- 3 repetitions per cell with short synthetic prompts. Latency was measured from one machine with 5 requests running concurrently.
- Only the four model/effort combinations above were tested.
- The cost of the tool arm's second request was measured without prompt caching.

## Evidence

- Harness: `/tmp/rk-build/proof/format-study/trial.ts`
- Raw rows (text, cards, validation, per-request ms, first-token ms, usage): `/tmp/rk-build/proof/format-study/runs.jsonl`
- Aggregate table: `/tmp/rk-build/proof/format-study/summary.txt`, built by `summarize.mjs`
- Smoke run without the forged-echo case: `/tmp/rk-build/proof/format-study/smoke.jsonl`
