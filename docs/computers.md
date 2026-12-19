# Persistent Computers

**Rules this adds** — The owner confirmed these seven choices on 2026-12-12. They extend the [original Computer decision](adr/0005-one-computer-per-rink.md). No provider has been selected or benchmarked.

## Confirmed choices

1. Give each Rink a private primary Computer by default. Allow trusted Rinks to share a Computer by explicit assignment. Explain that files, browser sessions and command-line credentials can then be accessible to all of them. Sharing a Rink with another person still [keeps private accounts separate](plan.md#sharing-approvals-and-memory).
2. A Rink can use additional authorized Computers, including ones on linked Machines.
3. Rinks may provision temporary isolated Computers within granted permissions and configured spending controls, return results and dispose of the temporary environment.
4. Default to Auto. Wake for work and sleep when idle, accounting for active work and live takeover. Offer Always running and Manual, where the person controls startup and shutdown. Idle timing remains open.
5. Support live desktop takeover, terminal, file management and transfers, application installation, resource and process inspection, restart, sleep, rebuild, snapshots, restore, duplication and migration where supported. Support conversational management too.
6. Start with a lightweight general template. Support reusable developer, office, research, custom and community templates.
7. Design for portability now and implement migration later. Transfer supported files, configuration and application state. A move may require signing in again and cannot guarantee transfer of live memory.

See the [live activity decisions](plan.md#computers-and-live-activity) for takeover, transfers, monitoring and opt-in desktop recording.

## Power controls

Open **Settings and access** on a Computer to choose its power mode. The setting applies to everyone using that Computer.

- **Auto** wakes for work. Enter a positive number of seconds in **Sleep after inactivity** to enable idle sleep. Fractions are allowed. Leave it blank or clear it to disable the timer. There is no default duration.
- **Always running** wakes for work and ignores the idle timer. You can still choose **Sleep**.
- **Manual** requires **Wake** before work on a sleeping Computer, including when the provider reports a pause that the Instance has not seen yet. Choose **Sleep** to stop it.

The worker checks for idle Computers on its regular clock. It waits for active Runs and operations to finish and for screen control to end before counting inactivity. Releasing control or revoking the controlling device starts a fresh interval. Restarting the Instance preserves the duration and its start time.

A Run with a selected Computer can use only that Computer, subject to the usual access checks. Runs without a selection can still use any authorized Computer.

Docker checks for processes beyond its init and keep-alive processes. Daytona and E2B check for processes that retain the Rinkie command marker. Processes started outside Rinkie or stripped of that marker can go undetected on these providers. Use **Always running** for unattended work that the provider cannot identify. Provider timeouts, outages and retention policies still apply. Sleep preserves the disk where supported. A stop can lose unsaved in-memory state.

On Computer creation or update, the API accepts `idleSeconds`. Omission keeps the current value and `null` clears it. Other modes leave a saved duration inactive until Auto is selected again.

## What the sources establish

- [Grok Bot](https://docs.grok.com/grok-bot/computer-and-apps) gives each member one computer. Bots share files, command-line credentials and browser sessions. Separate screens allow concurrent work. [Enterprise documentation](https://docs.grok.com/grok-bot/security/bot-computers) describes a Debian-based Firecracker microVM, encrypted durable disk and setup scripts. [Recreation](https://docs.grok.com/grok-bot/computers) replaces the system while keeping that disk. Manually installed packages can disappear.
- [Daytona](https://www.daytona.io/docs/en/persistence/) distinguishes disk-preserving stops, memory-preserving pauses and external storage. Check support and retention settings for the chosen runtime.
- [E2B](https://docs.e2b.dev/sandbox/persistence) documents pause and resume with memory and filesystem. [Browserbase](https://docs.browserbase.com/platform/browser/core-features/contexts) can persist a browser profile across sessions. A saved profile alone cannot recover an unsaved form.

## Proposed design

The Instance holds conversations, Routines, Run state, permissions, provider references and published results outside the Computer. A Rink can chat or use a Connector while its Computer sleeps. Keep a stable Computer ID across runtime replacements. The worker asks the selected host to start or resume it on demand. A provider adapter reports which operations it actually supports.

| State | How to preserve it | Limits |
| --- | --- | --- |
| Saved files and browser profile | Encrypted persistent storage scoped to the Computer | Sites can require sign-in again. A host failure needs a separate backup. |
| System and tools | Updated base image and a reproducible setup recipe | Record intended installations. Unrecorded system changes may disappear on rebuild. |
| Running apps and tabs | Hold active work open. Pause memory where supported when idle | A stopped process loses unsaved state. Recheck live pages, connections and remote actions after resume. |
| Published results | Copy verified versions to the Instance Library | Rebuilding a Computer must leave these accessible. |

In Auto, a scheduled Run can wake a Computer. A process monitoring events inside a sleeping Computer cannot. Prefer triggers on the Instance. Keep the Computer running for active processes or interactive takeover. No idle duration or deletion policy is assumed.

Allow parallel Helpers on distinct screens and work folders. Give a person exclusive input on a screen during takeover. Coordinate writes to the same document or browser session. Separate screens cannot isolate credentials. For untrusted code, propose a temporary isolated environment with only the requested inputs and an explicit return path for outputs. Never clone a signed-in home directory into it by default.

Keep placement explicit. A linked Machine can host a Computer or expose selected tools independently. If the host goes offline, keep chat available and surface the pending dependency. Moving data to another provider is a separate decision. Tailscale provides connectivity, not access grants.

## First validation

Compare a managed isolated desktop with a local Linux option. Check [KVM support](https://github.com/firecracker-microvm/firecracker/blob/main/docs/getting-started.md) before considering Firecracker on a VPS. Keep host administration, vault keys and database access outside Computers. Verify isolation before using real credentials.

Measure cold start, resume, active memory, idle storage charges and total cost on the same workload. Save a file and sign in to a test account, sleep, resume, then replace the runtime. Check saved data, tool setup and reauthentication separately. Test concurrent edits, phone takeover, lost connectivity during an external action, revoked access and recovery from a separate backup. A disk surviving restart does not prove disaster recovery.
