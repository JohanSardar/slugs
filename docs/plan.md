# Rinkie product plan

**Rules this adds** — The owner chose these defaults for memory and initiative.

- Each Rink has private memory and can use shared personal knowledge it has permission to see. Make it easy for the owner to give one Rink access to another Rink’s memory without opening it to every Rink.
- Guide initiative through the Rink’s instructions. Notice useful opportunities, offer next steps and ask a follow-up when it helps. Mentioning an ambition alone should not launch extensive planning, background work or ongoing monitoring. A direct request can be enough to act with authorized tools. The user can also set up ongoing work later.

## Current implementation scope

See [accounts and owner-operated servers](ownership.md) for the official web and desktop onboarding, access, migration and deployment requirements. Preserve the approved Apricot default, VS Code theme roles and independent manual image settings. Match the requested T3 Code dictation interactions with empty and populated drafts. Verify live viewing, takeover and return of control.

The owner requested broad coverage of popular connections, including revenue, finance, analytics and commerce. The [catalog](connectors.md) now has 408 listings across 19 categories. Distinguish discovery, authorization, successful tool use and revocation. Keep a setup requirement visible when provider credentials are missing. An app signs in once for the owner’s personal Rinks. Offer related Google and Microsoft services together and honor the owner’s choices and the permissions returned by the provider. Keep writes explicit and preserve existing revocations.

Evaluate real agents with a separate frontier model acting as the user across short requests, long delegated work and recurring workflows. Include corrections, interruptions, commercial decisions and downstream use of results. Verify artifacts and actual actions separately from qualitative review. Following [Sutton’s Bitter Lesson](http://www.incompleteideas.net/IncIdeas/BitterLesson.html), prefer general tools and verifiable feedback over task-specific heuristics. **Never test or tune Rinkie with weak/small/budget models (such as Qwen, local small llama.cpp models, or flash/budget models)**, and never add prompt or tool-result crutches to help weak models pass tests. Keep authorization, transactional receipts and scheduling precise. Let the model and owner judge intent and quality.

Follow [Grok Bot’s skills and routines](https://docs.grok.com/grok-bot/skills-routines-and-automations) for add-ons. Discover apps and packaged skills in Connections, inspect what they provide and enable them for the intended Rink. Keep provider sign-in and access grants separate. Let people teach a skill in chat, reuse it by name and schedule it separately. A private collection of reusable instructions is distinct from Library files. No public result links.

## Conversation and parallel work

**Rules this adds** — The owner chose conversation, context and scheduled instructions. The December 15 walkthrough puts Activity in the Rink’s profile and removes the separate Activity and Computers shortcuts from the sidebar.

“I’m growing my company” gives the Rink context. It can talk through what would help. “Compare these competitors” asks it to act. “Send me that comparison every Friday” asks it to save a schedule. Use conversation and model judgment to understand the difference. Leave personal lists, checklists and project management to optional Connectors.

One Rink can work on several requests at once while talking with you. Show its live work in Activity and return results to the originating conversation. Let people reply to, inspect, redirect or stop individual pieces of work without organizing them first.

The owner confirmed three interaction rules for parallel work.

- Keep one live summary in chat and give Helpers distinct, consistent icons. List jobs compactly under the Rink on the left. Show current work in the right Activity panel with expandable history and controls for the selected job. Give reports and wide tables room to open and preserve the reading position on return.
- Keep the composer available while work runs. Prioritize direct messages over background updates. The Rink uses context to interpret a new message. A direct reply targets the referenced work.
- Coordinate parallel work using actual provider capacity, available Computers and configured spending controls. Do not impose an arbitrary product-wide concurrency cap.

The owner requested all capabilities from the [Grok comparison](grok-bot.md). That comparison sets scope, including later work, without importing vendor defaults. The sequence below is recommended. Hyperthymesia integration is deferred.

## Organization and extensibility

**Rules this adds** — The owner confirmed all five choices below.

- Each Rink has a continuous main conversation. People can also start separate conversations and threads.
- Start with one personal [Workspace](../GLOSSARY.md). Additional Workspaces can have their own members, Rinks, shared knowledge, connections and files.
- Each Rink can optionally have its own external identities, including email addresses, phone numbers and accounts on supported messaging services.
- Peer Rinks can contact one another, discuss requests, delegate work and return results without the owner coordinating each step. The owner can inspect these exchanges and the delegated work. Existing access permissions still apply.
- Design for community contributions of Rink templates, skills, connectors, tools, interface widgets, Computer environments, external agent harnesses and themes. Defer a marketplace.

## Sharing, approvals and memory

**Rules this adds** — The owner confirmed the following choices.

- Sharing an existing Rink keeps its private history, memories, files and signed-in accounts private. Choose which conversations and knowledge to share. Library files stay private. Use a separate Computer for shared accounts.
- Ask requests approval before consequential actions. Auto is the default and uses judgment about when to ask. Full access acts independently within granted permissions. Allow overrides per Rink, Machine, Connector or Workspace, including through natural-language instructions. A mode alone cannot grant access to an account.
- Forget removes retained memory. Delete removes the original conversation, file or record. Temporary chats do not contribute to persistent memory. People can inspect the sources of remembered facts. This does not define temporary chat storage, backup retention or authority to delete shared originals.

## Models, context and delegation

**Rules this adds** — The owner confirmed all six choices.

- Use the selected model unless optional automatic selection is enabled within an authorized list. Support Instance defaults, Rink and role settings, per-request overrides, reasoning effort, configured fallbacks and usage reporting.
- Search across the Rink’s own authorized conversations by default. Support isolated chats and respect temporary chat privacy.
- Rinks can organize editable, versioned, searchable knowledge documents alongside structured memory and original history.
- A Rink can give a Helper a focused brief, selected messages or a fork of its authorized working context.
- Offer external harnesses including Claude Code, Codex, Pi, Ozi and OpenCode. Integrate progress, steering and results where supported. Check what can be sent to each destination.
- Discover tools from a lightweight catalog and load detailed definitions on demand.

## Installation, ownership and distribution

**Rules this adds** — The owner confirmed the following seven choices. These describe product scope across releases.

1. Start with self-hosting. Support a desktop installer with guided local setup, one-command installation, Docker Compose and eventually managed Rinkie Cloud.
2. The desktop app can run a local Instance, connect to existing Instances, switch between them and eventually create a cloud Instance.
3. Support whole-Instance migration and individual Rink export and import. Preserve personalities, chats, memory, skills, Routines, files, Library, Workspaces, Computer configurations, settings and permissions where applicable. Migrate supported credentials securely and identify accounts requiring reauthentication.
4. Support manual backups and configurable automatic encrypted backups to local or external destinations, including S3-compatible storage. Include retention controls, verification, tested recovery and restoration of a Rink or an entire Instance.
5. Offer Stable, Beta and Development channels with manual and automatic updates under self-hoster control. Include database migrations, pre-update backups and rollback where technically possible.
6. Self-hosting requires no central account or telemetry. Support local authentication, optional external sign-in, optional crash reporting and diagnostics, and fully local operation with local models. Collect no conversation content for Rinkie without explicit consent. Show what data goes to external providers.
7. Define a common extension format early for Rink and Computer templates, skills, connectors, harnesses, model providers, widgets, tools, themes and automation triggers. Extensions declare requested permissions and support independent installation, updates and removal. Support GitHub distribution and defer a marketplace.

## Navigation and interaction

**Rules this adds** — The owner confirmed these seven directions. Keep the app calm at rest and reveal more controls and detail as work grows.

1. Make conversation the primary way to use Rinkie. Keep advanced work management accessible without requiring it for everyday chat.
2. Nest conversations and live Helpers under their Rink, with a separate Groups section. Keep Workspace switching, Search, Needs you, Library, Connections, Saved messages and Settings reachable. The fixed sidebar toggle folds the desktop list into a slim rail. Leave the Mac title area free of the wordmark. Reach the Rink’s profile from its name or the panel control in chat.
3. Return to the last active conversation or screen by default. Let people choose their startup destination.
4. Support desktop tabs, split views, multiple windows, detachable Computer views, resizable panels, keyboard switching, dragging files between conversations and restoring the layout.
5. Provide a universal command bar (⌘K on Mac) for search and natural-language actions. Support a system-wide desktop shortcut later.
6. Show subtle per-Rink activity, inspectable progress, Helpers, files and tools, and expandable technical history including model usage, costs and errors. Let people interrupt, redirect or stop work from its details.
7. Support conversational setup wherever practical, including Rink creation, configuration, connections and Routines. Present required permissions and sign-in controls in context.

## Conversations and interaction with Rinks

**Rules this adds** — The owner confirmed these nine directions.

1. Accept messages during replies, support interruption, redirection, parallel requests, direct replies, branching from any message and continuing earlier work. Let the Rink interpret intent using context and tools. The owner approved all three layouts for parallel conversations, with a side chat, topic tabs or split panes.
2. Update the Atlas line in place. Show individual work beside chat with progress, steering, stop controls and results. Allow replies in a thread. Keep detailed execution history expandable.
3. Keep the composer compact until it needs to expand. Put files, Library and tools in the + menu, with independent pins, microphone, model choice and Send. Support images, voice, screen context, scheduling, reasoning settings and Computer selection. Allow natural language and universal @ references to accessible people, Rinks, past results, files and other resources.
4. Support Story, Compare and Explore as rich response formats. Use standard Ghoul components for interactive replies such as forms, comparisons, maps, documents, charts and live previews. Sandbox custom interactive content.
5. Combine quick actions on hover or keyboard focus, a full menu beside the message and searchable commands for that same message. Keep the menu reachable by touch. Offer applicable message actions including edit, copy, reply, forward, share, pin, bookmark, react, regenerate, branch, schedule a follow-up, save to memory, forget, read aloud, inspect sources and execution, and delete. Preserve relevant history across edits and regeneration. Show which external actions already happened.
6. Groups support individual and multiple mentions, collaboration, independent answers, debate, critique, threads and delegation. Support inviting people and Rinks with history controls. Rinks may temporarily invite authorized peers when useful within existing sharing permissions.
7. Support dictation, recorded voice messages and interruptible live conversations during navigation and tool use. Screen sharing requires permission.
8. Unify accessible channel history while preserving separate identities and audiences. Continue across devices, reply to the originating channel, access voice transcripts and sync drafts and read positions where supported.
9. Let personality instructions and model judgment guide message length and grouping, reactions, follow-ups, initiative, discoveries and tone for different people. Support distinct avatars and voices. Avoid artificial typing delays and forced mannerisms.

## Computers and live activity

**Rules this adds** — The owner confirmed the following seven choices.

1. Open the chosen Computer directly from the Rink’s profile in the same window. Keep Watching, Take control and Stop easy to find. Closing it returns to the originating profile and conversation without stopping work. Support full screen, floating picture-in-picture and separate windows where available.
2. An authorized person can take control at any time. Pause agent input on that screen while unrelated work continues. On handback the Rink observes the updated screen before resuming.
3. Send pointers, region selections, annotations, highlighted text and screenshots with messages. Extend this to the person’s own desktop with permission.
4. Show accessible Computers and their states together. Switch between screens and Helpers or watch multiple desktops simultaneously.
5. Support drag and drop where available, transfers between Computers and devices including phones, file browsing, opening files from chat or in local apps, and permissioned clipboard access. Allow conversational transfers.
6. Adapt Activity to the work. Show browser streams, terminal output, code changes, research sources, document previews, Connector operations and parallel Helpers where relevant.
7. Support execution and terminal history, file comparisons, screenshots and playback of recorded sessions. Make full desktop recording opt-in. Provide configurable recording and retention settings.

## Files, Library and interactive results

**Rules this adds** — The owner confirmed seven choices.

1. Offer a global Library of authorized results and individual Rink Libraries. Organize results automatically. Support pins, folders, favorites, search by name, description and supported contents, filtering by date, Rink, conversation and type, links back to accessible conversations and @ references.
2. Preview documents, PDFs, Markdown, spreadsheets, slides, images, video, audio, code, websites, apps, tables and charts where supported. Open beside chat, in a tab or in a separate window. Select a section to discuss or revise.
3. Revise in place with version history, comparison where supported, restoration, manual and collaborative editing where practical and standard exports. Use existing editors and connected apps where suitable.
4. Support static and live Pages that Rinks can build and update conversationally. Keep previews inside the private Library.
5. Rinks can build and preview apps in isolated environments with explicit data and tool access. Support conversational iteration, saving to the Library, sidebar pins, independent opening, source export and external deployment on request.
6. Give Rinks access to Ghoul for native-looking Pages, widgets and apps. Allow custom designs on request.
7. Keep the Library private. The owner removed sharing, including snapshot and live links. Follow the [Grok Bot Library](https://docs.grok.com/grok-bot/files-and-results#find-past-work-in-the-library) for pinned items, Today, This week and Older, showing five entries per group with Show more. Preserve existing uploads, folders, search, previews, downloads and history. Links back to an authorized conversation are internal navigation.

## Notifications and initiative

**Rules this adds** — The owner confirmed seven choices.

1. Let context, personality and model judgment guide outreach about results, questions, blockers, discoveries, events, follow-ups and automation opportunities. No fixed general notification frequency or default daily brief. The existing single nudge for unanswered approvals remains separate.
2. Support conversation, cron schedules, events and heartbeats. Rinks can schedule follow-ups within authorized responsibilities. Make scheduled activity visible, editable and cancellable.
3. Support silent chat updates, normal and important alerts, and explicitly authorized direct contact. Combine natural-language preferences with enforceable channel permissions.
4. Support desktop, mobile, browser push, email, connected messaging services, SMS and calls where available. Sync read state, avoid duplicate alerts across devices and offer quiet hours and per-Rink settings.
5. Where supported and authorized, allow replies, approvals, declines, answers, opening results, Computer takeover, stopping work and snoozing from notifications. Keep requests for human input in Needs you.
6. Rinks can suggest automations. People can accept, modify or dismiss suggestions. Obtain authorization before taking on a new ongoing responsibility.
7. Each peer Rink can take initiative within its responsibilities. A favorite or default Rink is optional. People can request coordination without a permanent supervisor.

## Settings, customization and onboarding

**Rules this adds** — The owner confirmed seven choices. Everyday use should be possible through conversation and contextual controls.

1. Guide new users through running locally or connecting to an Instance, with managed hosting later. Connect a supported subscription, API key or local model, or use an existing provider. Let people start chatting with their first Rink immediately after setup. Naming, avatar and personality are optional.
2. Create Rinks manually, by description or from templates. Support duplication and import. Offer conversational and manual control of identity, personality, voice, models, memory, tools, skills, harnesses, access, Computers, triggers, communication, system instructions, diagnostics and usage.
3. Group settings by Personal, Workspace and System. Support search, command bar access and direct links. Keep infrastructure controls out of everyday flows.
4. Support system, light, dark and custom themes, accent colors, density, font family and size, sidebar and navigation customization, shortcuts, reduced motion, Rink avatars and colors, and saved window layouts.
5. Centralize providers, applications and Machines. Show connection status, provider identity when available, permissions and recent authorized activity. Allow reconnect and revocation. Personal app access defaults to read for current and future personal Rinks. Shared copies, other workspaces, isolated chats and folders receive no automatic access.
6. Let Rinks inspect and change settings within granted permissions, presenting required approvals. Keep change history and support rollback where feasible.
7. Offer sign-in, reconnect, Computer setup or a folder picker in the originating conversation. Continue the same request when the correct resource and access are ready. Allow a different reply instead. Completing setup never approves a separate action.

## Rink profile

**Rules this adds** — The owner chose Activity, Library, Skills and Settings in the December 15 walkthrough. Keep the profile compact and remember the last tab and detail for each Rink in the window. Give documents room to expand. On narrow screens, open details in a single column. Everyday chat, the profile and authorized agent tools should operate on the same underlying settings.

- Activity includes Needs you, work, Routines, Computers and searchable history. Show each Routine’s instructions, triggers, next and previous runs, linked accounts and conversation. Allow manual and conversational edits. Offer an optional summary of changes while away.
- Library scopes results and sources to the selected Rink. Keep global Library available separately.
- Skills offers a simple Name and Instructions dialog for creating and editing a reusable procedure. Show Save, Cancel and Remove where applicable. Preserve associated reference files when renaming.
- Settings covers identity, behavior, voice, editable instructions, memory sources, model choice and access. Keep less common configuration under Advanced. Offer a plain editor and Markdown. Support inspecting authorized assembled instructions, loaded memories, available tools, selected files, usage and context compaction for the current turn and recorded historical responses.
- Keep subscriptions, Helper defaults, fallback, harnesses, costs, events, tools, Computers, delegation and communication available through their settings. Manage app accounts and MCP servers centrally in Connections. Show what each capability can do under current permissions, account availability and Machine state. Enforce permission boundaries independently of instructions.
- Record configuration changes with author, time, source conversation, differences and restoration. Allow temporary test conversations before applying changes. Support selective templates, duplication, backup, migration and export without inadvertently transferring credentials or private memories.
- Inspect observable execution events, files, sources, model selection, failures, retries and usage. Private model reasoning is outside the execution log. Keep advanced configuration reachable from everyday controls. Rinks can explain or change their configuration within granted authority.

## Visual identity

The owner wants clean, organized layouts with a stable theme structure, compact rounded rectangles with slightly more vertical padding than Linear, customizable colors and background images, recognizable app icons and colorful data views. Use the VS Code theme’s own colors for their corresponding controls. Let people change artwork, blur and opacity without recoloring the theme. See the [appearance study](design/appearance.md).

## First working path

From a browser, open a Rink hosted on the VPS. Drop in a file and ask for a revised version. Keep chatting while its Helper works. Change the request, close the browser and reopen the same conversation on a phone. See progress, answer a question through the Rink if needed, and open the verified result. Activity, the conversation and the Library refer to the same file. Repeat with a worker restart. Verify the change survives and the result appears once.

Then link a Mac over a tailnet. From the phone, request a file still on the Mac and save a revised copy back. Exercise offline, revoked and restored access. The first path works independently of the Mac. This pair of examples tests the foundation without depending on every integration.

## Full scope

### Conversation and work

- Peer Rinks, group chats, mentions, threaded replies, search, handoffs, personal and shared Rinks, templates and creation through conversation. Support chat-based setup of Machines, connections, Routines, skills and dashboards.
- Continue or correct earlier work using prior results, running Helpers and the live authenticated browser where available. Foreground chat remains independent of background work. Stop, steer, recover and check results. Helpers may delegate and coding harnesses can return reports, screenshots, files and recordings.
- Deliver Helper progress, interactive widgets, direct action approvals, missing-app setup and reconnect cards to the parent chat. Resume the right work from the response. Helpers route questions through the Rink. A Routine can track delegated work through completion before reporting its result.
- Needs you, files and execution history. Event triggers, schedules, heartbeats, self-follow-ups, run-now testing, last and next runs, suggested automations, event alternatives to polling and proactive connection health. No default daily brief.
- Editable personality, rules and preferences, personal and shared memory, optional memory providers, dated work logs, searchable sources and explanations of remembered facts. Reusable skills, including teaching by demonstration.
- Model fallback for availability problems, browser recovery when interactions stall, and recovery of interrupted Runs. Provider permissions, data sharing, cost and account choice still apply.

### Devices and results

See the [seven confirmed Computer choices](computers.md#confirmed-choices) for sharing, temporary environments, sleep modes, management, templates and portability.

- Web, Electron desktop and native mobile access. Sign-in, device pairing and revocation, local Instance option, remote HTTPS, optional Rinkie Connect, Tailscale, personal and team tailnets, private browsing and routing through a linked desktop.
- Mac Point and Chat, mobile share sheet, chat uploads and downloads, bidirectional transfers, authorized folders and local services. Connect phone capabilities such as calendar, contacts, location, reminders, photos, alarms and timers where the OS permits.
- Each Rink gets a private primary Computer by default and can use shared or additional authorized Computers. Support persistent working files and browser state, screens for parallel work, live viewing and takeover, storage inspection and management. Host on the Instance, a linked Machine or a sandbox provider. Offer separate Machine tools for local apps, shell, files, screenshots and desktop control.
- Per-Rink Library with pinned outputs, links, Pages, apps, generated media and documents. Preview, revise in place and save from chat or Activity. Transfer files directly between Computers, linked Machines, mail attachments, Drive, OneDrive and SharePoint.

### Tools and real-world actions

- Native-first connectors, multiple accounts, custom remote and local MCP servers, interactive MCP Apps, connector-specific skills, conversational discovery, sign-in and repair. Coding Helpers can build and test missing connectors from provider APIs and support publishing when requested.
- Encrypted credential vault, secure forms, password manager integration including 1Password, payment methods and approval previews. Shopping, structured comparisons, hotel reservations, checkout, order status and shipment tracking.
- Messaging channels including Slack, Telegram, WhatsApp, iMessage and Discord, individual Rink email addresses, shared-channel identity and replies back to the originating thread. Voice conversations, outbound calls, live call takeover, recordings and transcripts.
- Scheduled meeting attendance, listening, participation, notes and follow-up work. Generate images and video, and build private Pages and dashboards.

See [architecture and security](architecture.md) for the proposed implementation and the [earlier review](review.md) for unresolved tradeoffs. Customer hosting infrastructure remains deferred.
