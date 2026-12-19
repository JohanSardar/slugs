# Rinkie design review

**Rules this adds** — None. This review records prior decisions, corrects evidence and proposes changes for discussion. No prototype or deployment exists in this repository.

## What the owner confirmed

- Self-host on a VPS, keep local installation possible, and leave customer infrastructure for later. Owner and invited Members can have private and shared Rinks. Web and Electron share an interface. Native mobile shares logic. TypeScript and Pi remain good fits. A shared language still requires runtime checks of messages from other devices.
- Peer Rinks stay available during delegated work. Helpers can nest. Questions go through the Rink. Approval cards can go directly to the person. Independent Checks precede completion. Self-repair is deferred. See [delegation](adr/0006-every-rink-delegates.md).
- The owner chose [conversation and parallel work](plan.md#conversation-and-parallel-work). Activity shows ongoing work. Needs you collects questions and approvals. Saved instructions can run on schedules or events. Personal to-dos belong in optional connected apps.
- Editable personality and memory, searchable history, shared memory and optional memory providers. See the [confirmed sharing, approval and memory rules](plan.md#sharing-approvals-and-memory).
- Auto is the default alongside Ask and Full access. Earlier proposed mandatory exceptions for money movement, instruction changes and first Machine use were not adopted as part of these modes. An unanswered approval waits and gets one nudge. Timing is unspecified.
- Group chats route an unaddressed message to one Rink by description. Explicit mentions select the named Rinks. Templates, a description or a permitted Rink can create Rinks. Creation or editing by another Rink requires the person's approval. Imports come later.
- Personal account grants and native-first tools. Separate Computers, optional direct Machine access with approval rules, outgoing connections, HTTPS, QR pairing, revocable devices, optional Tailscale and a Rinkie Connect option. Phone capabilities follow laptops. Messaging channels and then voice come later.

The later [product plan](plan.md) includes skills, Pages, file transfers and the Library. The owner subsequently confirmed [installation, distribution, privacy, updates and recovery](plan.md#installation-ownership-and-distribution). The owner confirmed [navigation and interaction](plan.md#navigation-and-interaction). The [notification and initiative decisions](plan.md#notifications-and-initiative) cover outreach, permissions and delivery. Detailed layouts, channel defaults, storage implementation, spending limits, backup schedules and Computer idle timing remain open. The earlier approval nudge is a separate decision.

## Work and recovery

**Most important change proposed.** Keep one conversation per Rink available to receive input while separate work sessions run. Put scheduling and recovery in ordinary server code. A single TypeScript service with a durable database is enough to explore this design. No extra AI manager is needed. The owner chooses what the Rinks do. The server records what happened.

Use the [glossary](../GLOSSARY.md) to distinguish intent, Runs and responsibility. A Run can have several Helpers and external actions. Record who asked, which instruction revision each Helper saw, its parent, and the evidence returned. Track pending questions and approvals separately from progress. A scheduled report can run tomorrow while yesterday’s result still needs attention.

**Walkthrough for a future implementation**

1. Ask Travel to find a flight and draft an email. Continue asking about hotels while it works. A slow lookup can also block a turn, so delegation alone proves nothing about responsiveness.
2. Say “Tuesday instead.” A targeted reply can identify the work being changed. When multiple requests might match, recommend having the Rink clarify. Record which workers received the update. A late Monday result belongs to the earlier instructions.
3. The Rink asks about an ambiguous recipient. The system presents the exact send action when approval is required. Bind that approval to the actual sender account, recipients, content, attachments and current permission. Changing those details changes what was approved.
4. Suppose the provider accepted the email and the server restarted before recording success. Record the intended action before sending. Use the provider’s duplicate protection where supported. Look for a receipt or sent message on recovery. If evidence is inconclusive, the honest state is “send unconfirmed.” Ask the owner how to handle retry risk.
5. A Check should cite evidence appropriate to the request. A sent message establishes sending, not delivery. A second model reading the first model’s claim is weak evidence. Keep checks distinct from pre-action approval.
6. Test Stop with nested Helpers, a peer handoff and an action already submitted. Record cancellation requests separately from acknowledgments. Stopping a worker cannot recall an email. Decide whether Stop covers work a peer is also doing for someone else.

The owner’s Ozi prompt inspired keeping one outcome and reconciling interruptions. Rakazo’s [helper prompt](https://github.com/elie222/rakazo/blob/main/packages/adapters/src/tasks/background-helpers.prompt.ts) treats results as untrusted and checks for changed instructions. Its [execution code](https://github.com/elie222/rakazo/blob/main/packages/adapters/src/runs/lifecycle/run-effects.ts) distinguishes executing, uncertain and completed actions. [Grok’s documentation](https://docs.grok.com/grok-bot/chat-and-collaboration) supports priority for direct messages. A leaked prompt cannot establish production thresholds, costs or memory behavior. Use the observed interaction as the target.

## Access and sharing

**The largest unresolved risk.** A private Finance Rink can read private accounts. A shared Travel Rink asks it for a budget in a group chat. Who may request that lookup, whose data can be used, and what can the group see? Granting Finance access answers only the middle question.

Recommendation for discussion — carry the original requester, audience and agreed purpose through every handoff, scheduled Run, approval and Check. Enforce actual account grants in code. Keep the model responsible for interpreting intent. A reviewer model cannot grant a permission the person never gave. Apply the same reasoning to search, memory, files, screenshots, model providers and external coding agents. A scheduled Run needs an identifiable sponsor even if nobody is online.

A shared Rink with one persistent browser can already be signed in to a member’s private account. Hiding a connector from another member does nothing to that session. The owner chose a separate Computer for shared accounts and explicit sharing of private material. This can require a separate sign-in.

A vault reduces exposure of raw credentials. A logged-in browser or a shell with access to a profile can still act as the account. An unrestricted shell also undermines a read-only connector. Separate browser profiles, credentials and execution permissions where the promised grants differ. Treat direct Machine access as a separate capability from signing into the desktop app.

**Forget** removes retained memory. It is distinct from deleting the original. Removing a note can leave the same information in messages, search indexes, Helper briefs, backups or an external memory service. Erasing shared originals can destroy another person's records. Decide how to handle those conflicts before promising universal erasure.

## Connectors

The owner wants one place to connect accounts while keeping each provider’s tools. That can be a Rinkie settings experience over several transports. Separate three jobs.

- **Tools** come from official MCP servers where possible. A service API may still be needed for an operation missing from MCP.
- **Sign-in** can be managed directly or by a gateway. [Obot](https://docs.obot.ai/mcp-gateway/server-configuration/) documents upstream sign-in per user, including static OAuth registration. Its [repository license](https://github.com/obot-platform/obot/blob/main/LICENSE) is MIT. This refutes the previous blanket claim. A gateway can add another operator with credential access and still require provider registration.
- **Events** wake Routines. Being able to search mail says nothing about receiving a new-mail event. For example, [Gmail push](https://developers.google.com/workspace/gmail/api/guides/push) requires a watch, renewal and recovery for missed events. Keep the last successful sync distinct from the last attempt.

[Google’s setup guide](https://developers.google.com/workspace/guides/configure-mcp-servers) offers a personal quick setup for one Google Account. This is different from distributing a verified multi-user client. [Gmail scopes](https://developers.google.com/workspace/gmail/api/auth/scopes) do not express “only my bank label.” Filtering one search is insufficient if a second tool can fetch arbitrary messages. [GitHub](https://github.com/github/github-mcp-server/blob/main/docs/remote-server.md) offers read-only endpoints. Verify grants per provider and account type before promising them.

Compare direct access and Obot on the same real accounts when prototyping is authorized. Include two accounts at one provider, unattended refresh, revocation during a Run, tool coverage, event delivery and recovery. No live account connection was tested here. The earlier provider-by-provider one-click claims, setup times and vendor rankings remain unverified.

## Model access

[Anthropic’s terms for Claude Code](https://code.claude.com/docs/en/legal-and-compliance) distinguish running the official binary under stated conditions from routing a third-party application's model requests through Claude subscription credentials. Pi support alone cannot authorize the latter. Track sign-in, permitted use, rate limits and billing separately for each provider. Hosted credits remain a future business idea. Subscription activity and estimated API-equivalent spend also differ from actual charges.

## Computer and network

A Rink can have a persistent Computer identity without keeping a desktop process running for every chat. Compare on-demand desktop startup with always-running environments using the actual VPS before promising cost or capacity. Separate screens still share files, logins and possibly input focus. Test simultaneous edits and takeover. [Docker](https://docs.docker.com/engine/security/) control on the host is highly privileged. Keep this in mind before placing a Rink on the same server as the credential vault.

[Let’s Encrypt](https://letsencrypt.org/2026/01/15/6day-and-ip-general-availability) issues short-lived public IP certificates. A domain is convenient, not mandatory. A certificate does not solve home-router reachability. [T3 Connect](https://github.com/pingdotgg/t3code/blob/main/docs/internals/06_t3-connect.md) trusts a broker for login, uses a tunnel for normal traffic and has a webhook exception. [Direct pairing](https://github.com/pingdotgg/t3code/blob/main/docs/user/remote-access.md) can keep a route usable when cloud sign-in fails. Tailscale reachability depends on policy.

Recommend using the reachable VPS for the first self-hosted deployment. Keep managed Connect as a separate service decision for laptop hosts. Decide who can read traffic, how devices are revoked and whether an outage of Rinkie’s service should affect independent self-hosters. An outgoing Machine link cannot keep a sleeping laptop awake.

## Earlier discussion prompts

These are background scenarios for design work. They do not block the first working path.

1. Which real end-to-end request would make you trust Rinkie enough to use it every day? What would count as proof that it finished?
2. Should inviting a person to a Rink give them access to its existing browser sessions, memories and prior conversations? Can they ask it to act through your accounts?
3. Which actions can Auto take on your behalf, including when you are offline? Who approves an action involving another member’s account?
4. If a send or purchase might already have succeeded, how do you want uncertainty handled? What should Stop cancel across Rinks?
5. How can a person redirect one of several active Runs from chat? See the [parallelism scenario](harness.md#4-main-flows).
6. What should Forget remove from shared history and recoverable backups? What should still be visible after a restore?

For later discussion, settle licensing details before accepting outside contributions. See [licensing intent](adr/0001-agpl-license.md). Hosting economics, marketplace safety and UI refinements depend on the answers above.
