# Rinkie harness research

**Rules this adds** — None. Source review on 2026-12-11. These observations describe the cited revisions. The design choices below are recommendations for Rinkie. No runtime or model behavior was tested.

## Pi determines where to split the work

The [Pi 1.10.0 Agent](https://github.com/earendil-works/pi/blob/3d5c66a8c353f3806ce46e78ee0b9ff2153ea0e2/packages/agent/src/agent.ts#L382-L403) rejects a second prompt while a Run is active. Steering is queued input. The [loop](https://github.com/earendil-works/pi/blob/3d5c66a8c353f3806ce46e78ee0b9ff2153ea0e2/packages/agent/src/agent-loop.ts#L247-L308) awaits the assistant response, executes a batch of tools, calls finishTurn and then checks for steering unless the turn already ended. Tool preflight can happen before the effects themselves. A slow inline tool can therefore delay chat even with steering.

Use independent contexts for foreground conversation and delegated work. Starting a Helper returns a durable reference. The Rink can end its turn without an idle model call. Progress can travel to an activity card as data. A question or result wakes the Rink when judgment is needed.

The [lower-level API](https://github.com/earendil-works/pi/blob/3d5c66a8c353f3806ce46e78ee0b9ff2153ea0e2/packages/agent/src/agent-loop.ts#L111-L163) accepts an awaited event sink. It emits input messages too, so match already-saved inputs by ID. Persist the complete assistant tool request at message_end before dispatch. The continuation entry point refuses an assistant tail. On recovery, reconcile the pending calls and restore matching tool results first. A completed text reply belongs in the conversation without another model call.

## Rakazo assembles a turn from several sources

- [Run assembly](https://github.com/elie222/rakazo/blob/cb29b57e2abe4c0eec135d6dc5db8bbcf6bc8147/packages/adapters/src/runs/assembly/run-assembly-context.ts) combines compacted history, recent messages, capabilities and recalled memories. [Prompt organization](https://github.com/elie222/rakazo/blob/cb29b57e2abe4c0eec135d6dc5db8bbcf6bc8147/docs/prompts.md) keeps tool definitions close to feature instructions. Rinkie can use small composable sections and show where a recalled fact came from.
- [Tool discovery](https://github.com/elie222/rakazo/blob/cb29b57e2abe4c0eec135d6dc5db8bbcf6bc8147/packages/adapters/src/tools/lazy-tool-catalog.ts) separates search, schema loading and invocation. Expose connected capabilities by name and retrieve details as needed. Recheck the account at execution. Its size limits are implementation choices.
- [Helper instructions](https://github.com/elie222/rakazo/blob/cb29b57e2abe4c0eec135d6dc5db8bbcf6bc8147/packages/adapters/src/tasks/background-helpers.prompt.ts) tell the parent to compare results with newer instructions and treat them as untrusted. Rinkie also supports nesting and routes questions through the Rink.
- [Computer runtime](https://github.com/elie222/rakazo/blob/cb29b57e2abe4c0eec135d6dc5db8bbcf6bc8147/docs/computer-runtime.md) separates a persistent browser profile from a live display. The profile can survive while an unsaved form or active tab disappears. Store a browser handle, then observe the live page again on resume.
- [Action records](https://github.com/elie222/rakazo/blob/cb29b57e2abe4c0eec135d6dc5db8bbcf6bc8147/packages/adapters/src/runs/lifecycle/run-effects.ts) explicitly distinguish uncertain effects. A database transaction alone cannot prove an email went out.

## Ozi separates an outcome from a worker's report

The local Ozi instructions emphasize one outcome, scope, authority and proof. In the owner's [completion code](https://github.com/JohanSardar/ozi-harness/blob/765ac2a364926ebae5cca6373407c93c05905138/apps/server/src/ozi/Completion.ts#L224-L286), a pending Check may be superseded. Its [evidence code](https://github.com/JohanSardar/ozi-harness/blob/765ac2a364926ebae5cca6373407c93c05905138/apps/server/src/ozi/Evidence.ts) can tie a completed action to a receipt. These links may require repository access. For Rinkie, a Check should identify exactly which request revision and file versions it inspected. An editing request can be verified against a file. A sending request needs a provider receipt. No automatic self-repair is implied.

## OpenClaw and Hermes handle context differently

[OpenClaw](https://github.com/openclaw/openclaw/blob/14bb6e11accebe79777f0e2255dc9c7bed6c22aa/docs/tools/subagents.md) supports independent and forked contexts and returning results to the requester. Its [compaction guide](https://github.com/openclaw/openclaw/blob/14bb6e11accebe79777f0e2255dc9c7bed6c22aa/docs/concepts/compaction.md) describes preserving messages that arrive during summarization. For Rinkie, summarize a known prefix and keep the newer messages alongside it.

[Hermes](https://github.com/NousResearch/hermes-agent/blob/e2b426132053d57cd05f703f5cba254ae71acecd/tools/delegate_task_tool.py#L44-L72) distinguishes sessions able to accept later completions from one-shot callers. It can group related returns to avoid repeated parent turns. Its [compressor](https://github.com/NousResearch/hermes-agent/blob/e2b426132053d57cd05f703f5cba254ae71acecd/agent/context_compressor.py#L4099-L4140) handles orphaned tool messages. Rinkie can persist the destination even for an unattended Routine, preserve complete tool exchanges, and let the Rink choose which related outcomes it needs before answering.
