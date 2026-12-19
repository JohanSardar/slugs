# Model-as-user sessions

**Rules this adds** — None in the product. The session runner adds these rules to evaluation runs only:

- Each session segment stops after its `maxTurns` owner messages if the user model has not ended it. The numbers are in the session files and are test settings, not owner decisions.
- One variant per segment is drawn at random for each run. The Rink side never sees which; the trace reveals it afterwards. The user model gets it only after the Rink's first reply in the segment, so the correction cannot come before the first answer.
- It keeps the [runner's](runner.md) reach check, step timeout and startup timeout, and never answers an approval or question.

`evals/interactive.ts` runs **sessions** instead of scripted cases. A second model, the **user model**, plays the owner. It reads a persona and a private brief, writes each owner message from the conversation so far, makes the correction its brief asks for, asks for proof, and decides when it is done. The Rink answers through the real Rinkie API on a disposable Instance, exactly as in `evals/run.ts`. The two models never share a prompt: the user model sees only the Rink's replies, and the Rink sees only the owner's messages.

## Run it

Run it on a test worker using **frontier models only** (weak/small/budget models such as Qwen, local small `llama.cpp` models, or flash/budget models are banned by `evals/interactive.ts` and `AGENTS.md`).

```sh
node evals/interactive.ts --validate
node evals/interactive.ts --stand-in --user-url https://api.example.com/v1 --user-model claude-opus-5-5   # plumbing
node evals/interactive.ts --user-url https://api.example.com/v1 --user-model claude-opus-5-5 \
  --upstream https://api.example.com/v1 --upstream-model claude-opus-5-5 --out reports/evals/sessions
```

`--model provider/model` selects a Rink model already available on the Instance. `--session ID` runs one session; repeat it for more.

## Session format

Files in `evals/sessions/` are JSON arrays:

```json
[
  {
    "id": "finance-bakery-runway",
    "domain": "finance",
    "title": "What the session shows",
    "length": "short",
    "persona": "Who the owner is, in plain words",
    "segments": [
      {
        "day": 0,
        "goal": "The owner's private brief: what to ask, when to correct, what proof to ask for, when to be satisfied",
        "data": "Pasted verbatim after the owner's first message in this segment",
        "variants": [
          { "brief": "A correction the owner makes", "truth": { "runway": "about 7.1 months" } }
        ],
        "maxTurns": 5,
        "fireRoutines": false
      }
    ],
    "rubric": ["What a reviewer judges"]
  }
]
```

- `chat: "new"` opens a new conversation with the same Rink for that segment, so later parts test what the Rink kept outside the chat.
- `fireRoutines: true` presses **Run now** (`POST /api/routines/:id/fire`, as the Routines view does) on each enabled Routine of the Rink after the segment. The Routine run is recorded as its own step, and the user model sees what it posted. This is how a session tests a Routine without moving the clock.
- `truth` is for the reviewer. Nothing compares it with reply text.

## How a turn works

1. The runner gives the user model its persona, the segment brief, the conversation so far and, from the segment's second message on, the drawn variant (its last 12 messages, each Rink reply cut at 3,500 characters).
2. The user model writes the next owner message, or `DONE: satisfied - reason` or `DONE: unsatisfied - reason`. A first message in a segment is never accepted as `DONE`.
3. The runner posts the message to the Rink's conversation and waits for every run it started to settle, as `evals/run.ts` does, then records the step in the same shape. Universal facts and the [record helpers](../../evals/facts/records.ts) therefore apply unchanged.

## Facts and outputs

Session facts live in `evals/sessions/facts/<id>.ts`. Because turn numbers are not known in advance, [segment.ts](../../evals/sessions/facts/segment.ts) resolves a fact against a segment: `inSegment` (some turn of the segment), `endOf` (after its last turn) and `routineRunsDone`.

Each run writes `<id>.json` (the trace, plus `persona`, `variants`, `userVerdicts` and `library`, the text of every file the Rink keeps at the end), `<id>.md`, `<id>.user.jsonl` (every user-model request and raw reply), `summary.json` and `instance.log`.

The user model's `DONE` verdict is its own opinion as the simulated owner. It is evidence, not a grade. A small local user model can misread a correct answer or accept a wrong one, so the reviewer reads the trace against the rubric and the drawn variant's `truth`.

## Limits

- The user model is only as good as its brief and its size. It can drift from the persona, invent details or end early.
- Simulated days are labels and the clock does not move. Routines are tested with Run now, not with their schedule.
- The Rink side sees one owner. Groups, attachments, voice and Computers are not driven.
- One sample per session per run. Repeat runs to see variance.
