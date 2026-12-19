# Rinkie

Rinkie is an open source operating system for your life: persistent AI bots that work for you, remember, act on your accounts, and use computers and your own devices. Self-hosting comes first. A hosted service is planned.

## Language

### Product

**Rinkie**:
The whole system: the server, its apps, and everything it runs.
_Avoid_: Vrinky, bouncer, the platform, the app

**Instance**:
One running copy of Rinkie, either self-hosted by its owner or hosted for a customer.
_Avoid_: deployment, server, install

**Workspace**:
A personal or shared area within an Instance that groups members, Rinks, knowledge, connections and files.

### People

**Owner**:
The person who controls an Instance and decides who else may use it.
_Avoid_: admin, root, operator

**Member**:
A person invited into an Instance, with their own private Rinks and access to whatever is shared with them.
_Avoid_: user, seat, account

### Bots

**Rink**:
A persistent AI bot in Rinkie, with its own name, personality, and memory.
_Avoid_: bot, agent, assistant

**Run**:
An internal record of work started from a conversation or a trigger. It links progress, corrections and results to their origin.

**Activity**:
The live view of background work across accessible Rinks and Computers. Open an item to inspect, redirect or stop it.

**Needs you**:
The inbox for questions, approvals and other requests for your input. Independent work can continue.

**Helper**:
A short-lived worker a Rink starts to perform work in the background, so the Rink stays free to talk.
_Avoid_: subagent, worker, executor, child

**Connector**:
A link between a person's account in an outside app and Rinkie, which Rinks can be allowed to use.
_Avoid_: integration, plugin, app connection

**Routine**:
A saved instruction with a schedule (cron) or event trigger. Each occurrence starts a Run with the relevant context.
_Avoid_: automation, cron job, workflow

**Heartbeat**:
A Routine that wakes a Rink at a regular interval to look around and stay silent unless something needs attention.
_Avoid_: check-in, poll, ping

**Check**:
An independent review of the evidence for completion before delegated work is reported as done.
_Avoid_: verification, QA, review

### Computers and machines

**Machine**:
A linked device or server that can host Computers or give a Rink permission to use its own files, apps or shell. A phone can be a client without being a Machine.
_Avoid_: host, node, device, target

**Computer**:
A sandboxed environment with a shell, files, browser and screens. Each Rink gets a private primary Computer by default. Trusted Rinks can share one, and a Rink can use several.
_Avoid_: sandbox, container, VM, box, workspace

**Computer location**:
Where a Computer runs: on a Machine, on a sandbox service, on the Instance's own server, or on hosted cloud capacity.
_Avoid_: provider, backend, runtime
