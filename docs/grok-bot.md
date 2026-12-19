# Grok Bot compared with Rinkie

**Rules this adds** — None. The [product plan](plan.md) includes these capabilities from public product documentation and [release notes](https://grok.com/product/bot/changelog). Rinkie is in planning. “Gap” refers to the [earlier review](review.md). The suggested implementation is ours. The [Computer comparison](computers.md) also covers infrastructure explicitly documented by Grok. Undocumented implementation details remain unknown.

## A private route and a file bridge can coexist

A tailnet is a private network. Put the VPS and Mac on it and the Mac can connect to the Instance over that network. The Instance can also call an authorized service on the Mac. An outgoing connection describes who initiates contact. It can travel over Tailscale just as it can over ordinary HTTPS. [Tailscale Serve](https://tailscale.com/docs/features/tailscale-serve) can make a local service reachable inside the tailnet.

Grok supports [personal tailnets](https://grok.com/product/bot/changelog), [team tailnets and desktop traffic routing](https://docs.grok.com/grok-bot/private-networks), and [separate local execution controls](https://docs.grok.com/grok-bot/approvals-security-and-privacy). Its release notes explicitly mention uploads reaching the Bot computer and copies from the Bot computer to the user's computer. They don't specify the transfer protocol. There is no basis here for assuming that attachments require Tailscale or that Grok mounts the whole laptop.

| What you want | Smallest useful implementation |
| --- | --- |
| Drop a PDF in a chat, close the Mac and keep working from the phone | Finish uploading the selected file to the Instance and give the Rink a file reference usable on its Computer. The original Mac can go offline. |
| Ask from your phone for a file still on the Mac | Expose a file tool on the linked Machine. The Mac needs to be reachable. Use the same tool over the tailnet or the existing authenticated connection. |
| Put the finished spreadsheet back in a particular folder | Copy from the Computer to an authorized Machine destination and return the actual saved path. Offer normal download from the conversation too. |
| Work repeatedly with a live folder or private service | Use a permitted network share or app endpoint. [Taildrive](https://tailscale.com/docs/features/taildrive) shares folders but is currently alpha. A live folder depends on the host staying online. |

A file reference lets the model choose source and destination while software streams the bytes. The same operation can serve attachments, cloud storage, mail, Machines and Helper results. A file-only bridge does not require general shell access.

## Gaps with the most reuse

| Grok behavior | Rinkie already has in the plan | Planned capability |
| --- | --- | --- |
| Corrections and repeats continue tracked work. A browsing follow-up keeps the page and login. [Release notes](https://grok.com/product/bot/changelog) | Mid-run steering | Give the Rink recent Run references and a way to continue earlier work with its earlier results and live browser when available. Let the model resolve what the person meant. |
| A Helper can surface progress, a tool widget or a reconnect card in the parent chat. A routine waits for delegated results before reporting. [Release notes](https://grok.com/product/bot/changelog) | Helpers, questions through the Rink, direct approval cards | Reuse the parent conversation for progress and actionable tool results. Return the response to the waiting work. Preserve the Rink as the person’s conversational contact. |
| [Files and results](https://docs.grok.com/grok-bot/files-and-results) move between mail, Drive, SharePoint, OneDrive and the Computer. Cloud Agent evidence comes back as attachments. | Connectors, coding harnesses and file sharing | Let a Rink pass a file directly between tools. Return screenshots, recordings and reports alongside the answer, including from coding agents. |
| [Library](https://docs.grok.com/grok-bot/files-and-results#find-past-work-in-the-library), pinned results, Task files and [threaded replies](https://docs.grok.com/grok-bot/chat-and-collaboration) | Searchable history and a proposed Files view | Reuse the same saved results in chat, in Activity and in a per-Rink library. A reply can point directly at the item being revised. |
| [Point and Chat on Mac](https://grok.com/product/bot/changelog) and [phone sharing](https://docs.grok.com/grok-bot/mobile) | Desktop and phone apps | Send a selected screen region, document, link or photo to a Rink from the app you are already using. |
| [Dated work log and memory explanations](https://docs.grok.com/grok-bot/how-grok-bot-works) | Editable notes and conversation search | Give the model searchable evidence of prior work so it can answer “what did we do last time?” and show its source. |
| [Initiative](https://docs.grok.com/grok-bot/initiative) includes suggesting automations and spotting broken connections. [Routine tests](https://docs.grok.com/grok-bot/skills-routines-and-automations) run real tools. | Heartbeats, event triggers, history | Let the model suggest a Routine or a supported event instead of polling. Expose connection health and a way to run a Routine now. A real test can change data. |
| [Interactive MCP Apps](https://docs.grok.com/grok-bot/mcp) and [building a missing connector](https://docs.grok.com/grok-bot/how-grok-bot-works) | Native MCP and coding Helpers | Render provider-supplied interactive cards. A coding Helper could build and test a private connector from an API when no server exists. |
| [Vault](https://docs.grok.com/grok-bot/vault) supports secure forms, 1Password and payment details | Vault concept | Let a person complete a sensitive field in place and return control to the waiting Run. |
| [Team Bots](https://docs.grok.com/grok-bot/team-bots) can act for the person who mentioned them in Slack. [Handoffs](https://docs.grok.com/grok-bot/chat-and-collaboration) can return to the same thread. | Shared Rinks, channels and peer handoffs | Carry the asking person's identity and reply destination through background work. Preserve the existing explicit connector grants. |

## Additional planned capabilities

- [Meetings](https://docs.grok.com/grok-bot/meetings) with scheduled attendance, listening, live interaction and follow-up notes.
- [Outbound phone calls](https://docs.grok.com/grok-bot/chat-and-collaboration), live transfer to the person, transcripts and recordings. This is distinct from voice chat with a Rink.
- [Shopping and hotel booking](https://docs.grok.com/grok-bot/chat-and-collaboration) with structured results, order details and payment flows.
- [Image and video generation](https://docs.grok.com/grok-bot/files-and-results) and [live Pages](https://docs.grok.com/grok-bot/pages). Pages and teaching by demonstration were already proposed.
- [Desktop traffic routing](https://docs.grok.com/grok-bot/private-networks) for reaching sites from an office IP. This is separate from transferring files or running local commands.

## Keep the agent simple

Give each Rink its identity, instructions, relevant history, active Runs, available tools and the current state of its Machines and connections. Let it choose the approach, decide what deserves a follow-up, brief Helpers and explain results. A capability can be unavailable or require sign-in. Return that fact through the tool.

Software supplies the facts the model cannot create by reasoning alone, such as which account is connected, whether access was granted, which file was saved and which Run is waiting. Reuse Pi and the same tools across chat, Helpers and Routines. No separate AI manager, bespoke workflow per app or fixed delegation threshold is implied.
