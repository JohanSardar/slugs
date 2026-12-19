# External coding harnesses

**Rules this adds**

- The [owner’s destination check](plan.md#models-context-and-delegation) requires a grant for this Rink, Computer and CLI in addition to Computer access. Revoking and granting again gives a new grant identity. An earlier approval cannot use it.
- The [owner’s execution history decision](plan.md#rink-profile) and [credential boundary](architecture.md#security-to-design-and-verify) keep private reasoning and raw provider events out of receipts. Show assistant text, public step or tool boundaries and exit status. There is no new timeout, event count limit or automatic retry.
- For the owner’s requested follow-up, use a saved receipt for the same audience, Computer and CLI. Use the same approval mode as for the original type of action. Keep the original grants and the CLI’s own permission checks.

## What runs

Choose an installed CLI on a configured Computer. It uses that Computer’s working directory, local configuration, account, tools and provider. The adapter sends only the supplied prompt over standard input. It quotes the prompt as a single POSIX shell word for a fixed `printf '%s'` format. Even leading options, quotes, newlines and command substitutions arrive as data. The adapter never runs a host shell, installs software, supplies credentials or overrides the CLI’s approval settings.

| CLI                                                                        | New job                                                         | Follow-up                                                                  |
| -------------------------------------------------------------------------- | --------------------------------------------------------------- | -------------------------------------------------------------------------- |
| [Pi](https://github.com/earendil-works/pi/tree/main/packages/coding-agent) | `pi --print --mode json`                                        | 1.9.1 with `--session ID`                                                  |
| [OpenCode](https://opencode.ai/docs/cli/commands/)                         | `opencode run --format json` with `--standalone` when supported | 1.19.6 with `--session ID`                                                 |
| [Claude Code](https://code.claude.com/docs/en/headless)                    | `claude --print --output-format json`                           | 2.1.346 with `--resume ID`                                                 |
| [Codex](https://developers.openai.com/codex/noninteractive/)               | `codex exec --json -`                                           | 0.177.1 with `codex exec resume --json ID -`                               |
| Ozi                                                                        | `ozi say --json -- PROMPT`, then `ozi wait thread … idle`       | 0.1.0 with `ozi steer --thread ID`, or `ozi thread ID --message` when idle |

OpenCode 2 can create a missing session with `--session`. Only version 1 offers follow-up receipts, and the command checks the major version again before sending. OpenCode 2.5.1 was tested for new jobs. Codex rejected the unversioned test directory. The isolated protocol trial used `--skip-git-repo-check` there only. Rinkie leaves that check enabled.

Ozi runs as a server on the Computer. `packages/harnesses/session.ts` passes the prompt as one quoted word after `--`, waits until the thread is idle and prints Ozi’s thread projection. `result.ts` keeps the answer and step kinds for the latest run and keeps the thread for a follow-up only after a completed turn. A follow-up thread ID must match `^[a-zA-Z0-9][a-zA-Z0-9:._-]{0,127}$`. The installed CLI (0.1.0) was checked against its own `ozi serve`; a completed turn was checked only with a fixture in the shape of a real projection. Stop ends the waiting command but not the turn on the Ozi server. Ozi’s own configuration decides which provider it sends data to. [Ozi research](harness-research.md) describes review and evidence.

The CLI can read files and use tools or signed-in accounts on that Computer. Its own configuration determines where it sends data and what it retains. Grant only a destination suitable for the prompt and accessible files. An isolated Computer can narrow that scope. This grant controls the harness tool. It cannot constrain someone already authorized to run arbitrary shell commands there.

## Following up

A successful invocation with an unambiguous supported session ID returns a Rinkie `resume` reference, `computer` and `cli` alongside the public result. Each Computer lists its available references in `harnessReceipts`. A [direct reply](plan.md#conversation-and-parallel-work) marks receipts from the referenced request or answer with `replyTarget`. In a direct conversation, `find` with `where: "receipts"` can match the earlier prompt and show the result, including for a job that needed no approval. A decision ID and a resume reference serve different purposes.

Use the same Computer and CLI with the selected `resume` and a new `prompt`. For a separate task use `new`. Older calls without this field still start fresh. Needs you shows the request on the selected receipt and the follow-up separately. Only the new prompt goes to the CLI. The CLI resumes the current session even if the selected receipt predates another turn. It does not roll back files or conversation history.

The worker resolves the reference during preparation and again after approval. It accepts a correction to the same Run or a new direct owner message to the same Rink in that chat. A peer request can arrive in a Rink’s main chat but return to a different audience. Such work can only continue its own Run. The original Computer and harness grants must still match when `operate` dispatches the command. The CLI ID stays in private effect metadata and is absent from the model’s tool result and the owner’s approval.

## Output and recovery

Computer exec buffers until exit. Pi assistant text comes from completed messages, OpenCode text from text parts, Codex text from completed agent messages and Claude text from successful results. Raw streams stay transient. The projection excludes stderr, malformed or unknown records, partial deltas, tool arguments and results, reasoning and provider metadata. That also loses CLI diagnostics and detailed tool evidence. A missing executable can return exit code 127 with no text. A CLI can still put sensitive material in its public answer. The projection cannot identify secrets inside prose.

On three real Pi runs and one OpenCode run, the projection retained all 276 bytes of public assistant text. Pi’s 85, 72 and 70 records each yielded two tool boundaries and one answer. OpenCode’s three records yielded two step boundaries and one answer. These samples do not establish compatibility with other CLI versions.

Replay the receipt by Run, revision and call. An interrupted dispatch with no receipt has an unknown outcome. Inspect effects before requesting new work. Stop passes through the Computer abort signal and cannot undo prior writes. A revision can invalidate the old Run. Exec has no live input or output channel for steering or attaching to a session. A changed brief needs an explicit new invocation. A receipt without a saved reference cannot identify a prior session. A failed continuation never falls back to the latest session or starts a fresh job automatically. Inspect the actual edits through the Computer before relying on the assistant’s answer.
