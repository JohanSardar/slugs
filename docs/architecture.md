# How Rinkie runs

See the [agent harness](harness.md) for turn handling, delegation, context and recovery.

**Rules this adds** — None. Proposed implementation for the [product plan](plan.md). No infrastructure has been deployed by this design work.

## Follow one request

A phone asks a Rink to revise a spreadsheet on a Mac. The Mac and VPS are on the same private Tailscale network. The phone might be using ordinary cellular data.

1. The phone signs into the Instance over a reachable HTTPS address. The API verifies the session and conversation membership. It saves the message and work to start in one PostgreSQL transaction. A client request ID lets a reconnect identify the same submission.
2. The API acknowledges receipt immediately. A database notification wakes a worker. Outstanding work is stored in the database so a missed notification can be recovered. Clients receive live events and can catch up from their last saved position.
3. The worker loads that Rink’s instructions, relevant context, active Runs and available tools into Pi. The model interprets the request, briefs a Helper and stays available through a separate conversation session. A worker is ordinary software that can run many sessions. A Helper is one such session.
4. The Helper requests a file through the Mac’s paired bridge. The Instance checks the actual grant. The bridge transfers bytes into authorized storage. The model can inspect the content it needs without having to reproduce the file as text.
5. The Helper works on its Computer, submits the result for a Check and requests the save through the bridge. Chat, Activity and Library reference the resulting file. Record separately whether the Mac accepted the save. If it went offline, a finished cloud copy and a pending Mac save are different facts.

## One installation with separate responsibilities

| Component | Responsibility |
| --- | --- |
| Clients | Shared web and Electron experience, mobile UI, file picker, notifications, screen viewing and takeover |
| HTTPS entry and API | Serve web and authenticated requests, verify incoming events, receive messages and uploads, stream updates, connect paired devices and authorize screen sessions |
| Message handling | Within the API, normalize chat, channel and device events with sender, audience, thread, attachments and reply destination. A message can steer a Run, answer an approval or begin new work. |
| Worker | Run Pi conversations, Helpers, Checks, schedulers and recovery. Use independent sessions so waiting on one tool does not hold the conversation. Handle device and model calls asynchronously. |
| Tool adapters | Use the same permission checks and results for connectors, file transfers, browser, shell, Machine commands and external coding harnesses |
| PostgreSQL and file storage | Record identities, grants, conversations, Run history, pending work and action receipts. Store files separately by reference. Start with persistent disk on the VPS and allow object storage later. |
| Computer provider | Create the Rink’s isolated working environment locally, on a Machine or remotely. Supply controlled file and screen access. |
| Machine bridge | Paired desktop or background software reports available capabilities, checks local permission, executes calls and returns results. It can run independently of an open chat window. |

Propose one TypeScript codebase with two backend process roles, API and worker, on one VPS. A Rink is saved identity and state with on-demand sessions. A new Rink does not require a new API, worker process or VM just to chat. The AI model itself runs at the chosen provider or local inference endpoint. A Computer is needed for desktop work. A connector lookup can run directly from the worker.

Use durable ownership of a Run so competing workers cannot both commit its next step. Keep separate resources for tasks that can run concurrently. Coordinate use of the same screen or document. A worker can persist a waiting approval and release compute. A new worker can resume saved progress after a restart. External actions still need provider receipts or duplicate protection. See [recovery](review.md#work-and-recovery).

## How this compares with Rakazo

Rakazo has separate web, API and worker applications. Its [message handler](https://github.com/elie222/rakazo/blob/cb29b57e2abe4c0eec135d6dc5db8bbcf6bc8147/apps/api/src/threads/thread-send.ts) is part of the API. Both [API](https://github.com/elie222/rakazo/blob/cb29b57e2abe4c0eec135d6dc5db8bbcf6bc8147/apps/api/src/app.ts) and [worker](https://github.com/elie222/rakazo/blob/cb29b57e2abe4c0eec135d6dc5db8bbcf6bc8147/apps/worker/src/index.ts) instantiate the agent runtime. Its [dispatch guide](https://github.com/elie222/rakazo/blob/cb29b57e2abe4c0eec135d6dc5db8bbcf6bc8147/docs/run-execution.md) describes starting a due Run immediately in the process that created it, plus worker recovery. Graphile handles scheduled and maintenance jobs. [Deployment layout](https://github.com/elie222/rakazo/blob/cb29b57e2abe4c0eec135d6dc5db8bbcf6bc8147/docs/self-host-split.md) separates device and screen routes.

Rinkie can use the same separation of concerns with one execution path through workers. The extra handoff adds latency and a worker outage delays replies. In return, model calls and tools stay out of the public request process. Measure first-reply time and chat responsiveness during heavy work before splitting further. A separate public bot API for scripts could reuse message handling later. It is not required to connect our own apps.

## Tailscale and device placement

A tailnet is a private network of permitted devices. An outgoing connection can use that network. The network supplies a route, the bridge supplies tools and Rinkie grants authority. These are independent.

| Location | Use the UI | Host an Instance | Host a Computer | Offer tools to a Rink |
| --- | --- | --- | --- | --- |
| VPS or second server | Usually accessed remotely | Yes | With compatible isolation | Paired bridge or permitted services |
| Mac, Windows or Linux computer | Browser or desktop app | Local option with required runtime | With a compatible VM or sandbox runtime | Files, apps, shell, browser or screen as granted |
| Phone or tablet | Browser or mobile app | Outside current plan | Outside current plan | OS-supported features with app permission and availability |
| NAS or private server | Browser if available | If it supports the stack | If it supports the runtime | File share or supported API, even without a full bridge |
| Managed sandbox such as E2B | View through Rinkie | Separate from the Instance | Yes, subject to provider support | Its own tools and files. Private access requires an explicit route. |

- **Private installation.** Use an HTTPS address reachable inside the tailnet. Remote clients need an allowed path, such as Tailscale on a phone. External webhook senders also need a reachable endpoint or relay.
- **Mixed installation.** Use a public authenticated HTTPS address for the UI and the private network for Machines. A phone can use the UI without joining the tailnet. A Machine can also dial out to the Instance over HTTPS without Tailscale.
- **Multiple networks.** A dual-network setup can use a separately paired bridge on each network. Have each expose the specific services intended for Rinks. The VPS does not need unrestricted access between networks. Desktop traffic routing is a separate capability for sites that need a particular network location.
- **Offline.** Closing a client leaves VPS work running. Sleeping the only Instance host interrupts the whole service. Sleeping a linked Mac interrupts Mac-dependent steps. A completed upload is usable independently. A live share needs its host. Pairing a new device does not migrate an existing Computer’s files, logins or running browser.

## Security to design and verify

- **Entry and identity.** HTTPS, authenticated sessions, single-use pairing, individual device revocation and authorization on each conversation, file, action and live stream. Authenticate inbound webhook senders. Keep databases, worker control and raw remote desktop endpoints private.
- **Shared work.** Retain the requester, audience, account, Rink and authorized scope through Helpers, handoffs, recurring work and replies. Check current grants at execution. Treat a browser session, shell or shared folder as access in its own right. Sharing a Rink with a logged-in browser can share the account. See [open sharing questions](review.md#access-and-sharing).
- **Tools and prompts.** The model plans and judges relevance. Tool implementations enforce actual grants. A website, email, stored note, MCP output or Helper result is data and cannot itself grant new permissions. Scope connector tokens and sandbox third-party code and interactive cards. Keep long-lived credentials out of model context, chat and logs. Encrypt them with keys stored separately from data. Account data sent to a model still goes to that provider.
- **Computers.** Isolate Rinks from one another and the host. Keep host administration, Docker control, database credentials and unrelated tailnet routes beyond sandbox access. Consider stronger VM isolation for untrusted code. Separate processes on one VPS share a failure domain. An administrator of the host can potentially access the data.
- **Approvals and recovery.** Auto is the selected starting mode. Model review operates within grants. Bind approval to the actual account, destination and action. Recheck after edits or revocation. Keep a record of external effects and uncertainty. Cancellation cannot undo a completed purchase. Protect backups and test restoring data and keys together before relying on them. Backup schedule and retention remain open.
- **Scope still to settle.** Follow the [confirmed sharing, approval and memory rules](plan.md#sharing-approvals-and-memory). Resolve conflicting overrides, shared deletion authority and backup retention before promising specific behavior. Recording and payment features need provider and consent review. Avoid assuming perfect isolation, end-to-end encryption or universal provider support.
