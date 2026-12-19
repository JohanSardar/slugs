# Media review of two practitioner videos

**Rules this adds:** None. This is research for writing eval scenarios. It sets no product behavior.

Checked 13 Dec 2026. This follows up [sources.md](sources.md), which says the attached videos were not watched. This review watched two of them:

- the strongest editing workflow, [@ashnichrist, 4 Nov](https://x.com/ashnichrist/status/2118079578786681002);
- one coding/ops workflow, [@shippingwithai, 20 Sep](https://x.com/shippingwithai/status/2101668558040391755).

## Method

- Post text and media URLs came from the public FxTwitter API. No logins were used.
- The original MP4s were downloaded from `video.twimg.com` onto a disposable E2B worker (Debian 12, 2 vCPU, about 470 MiB RAM). The worker extracted frames with ffmpeg 5.1 and transcribed the audio with faster-whisper `base.en`. The long video was transcribed in 2-minute chunks after a whole-file run ran out of memory.
- Small JPEG contact sheets and crops were copied back for viewing. They are not in the repo. No video was processed on the host.
- Two seeks into the 1080p stream (9:45 and 10:15 in the second video) got HTTP 5xx errors. Frames 30 seconds apart cover that stretch instead.

Each finding has one of three labels:

- **Visible:** shown on screen at that timestamp.
- **Narrated:** said in the voiceover or captions, and not shown.
- **Extrapolated:** my inference, which neither of the other two confirms.

Timestamps are offsets into the video. Machine transcripts misspell names, for example "Cloud Code" for Claude Code and "Grockbot" for Grok Bot. The quotations below were checked against the frames wherever text appears on screen.

## 1. @ashnichrist: short-form editing pipeline

Vertical video, 1080×1920, 1 min 25 s. The post quotes a [@bot announcement](https://x.com/bot/status/2118043939592942052), which was not reviewed. The video is a finished, edited short about how the short itself was made, so the chat screens it shows are the planning messages for this same video. That allows a direct check of plan against output.

### Timeline

| Time      | What is on screen                                                                                                                                                                                                                                                                                                    | Label                   |
| --------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------- |
| 0:00–0:03 | Hook text "STOP Editing Your Reels" with word-by-word captions. Spoken: "I make 35 short form videos a week and I don't edit my own reels anymore."                                                                                                                                                                  | Visible, narrated       |
| 0:04–0:07 | Title card "Welcome to Grok Bot Baddies Ep 4: Shortform Editing". The bots are introduced as an editing team named Katie, Nikki and Anastasia                                                                                                                                                                        | Visible; names narrated |
| 0:08–0:11 | B-roll at the kitchen table, then at a laptop. Header "Step 1: Storyboard"                                                                                                                                                                                                                                           | Visible                 |
| 0:11–0:25 | Scrolling chat cards. A bot message gives numbered transcript lines, each with a layout spec (see below). A user reply quotes the lines and adds edits                                                                                                                                                               | Visible                 |
| 0:26      | Spoken: filming "two to three yaps a day, so this takes about 10 minutes"                                                                                                                                                                                                                                            | Narrated                |
| 0:28–0:41 | "Step 2: 1st edit". A timeline graphic with the tracks Text, Effects, A-roll (`IMG_7486.MOV`), Captions and Audio, beside a preview with the earlier hook "I Don't Edit My Own Reels Anymore". The A-roll clip shortens as cuts are made. Spoken: 20 min to 1 h; the bots handle "all the cuts, captions, text hook" | Visible, narrated       |
| 0:42–0:47 | "Step 3: My Revision", B-roll                                                                                                                                                                                                                                                                                        | Visible                 |
| 0:48–0:53 | "Step 4: Edit 2". Caption blocks fill in and three effect markers appear on the timeline                                                                                                                                                                                                                             | Visible                 |
| 0:54–0:59 | "Step 5: Final Render". The user sends "locked. send to el to schedule for asap". A bot named **Katie · SFV Editor** replies: "Locked. I'm rendering the full-quality final now. Then I'll back it up to Drive and send it to El to schedule as soon as possible, about 30 to 40 minutes from now."                  | Visible                 |
| 1:00–1:17 | Tip: ask for a low-resolution version on every revision and render at full resolution only at the end, to save usage and time. A "Grok Bot usage" bar graphic                                                                                                                                                        | Narrated, plus graphic  |
| 1:18–1:24 | Call to action "Comment WORKFLOW", scrolling the author's workflow page                                                                                                                                                                                                                                              | Visible                 |

### Storyboard detail (0:11–0:25)

The bot's storyboard maps each transcript line to on-screen elements with exact pixel geometry. Three examples:

> "Grok Bot Baddies Ep. 4:" is 64px at y170–240, with "My AI Editing Team" below it in 96px purple italic at y250–360. A slow zoom goes from 100% to 108%.

> A real screenshot of my numbered layout-rec message (900×420, x90, y950–1370) sits below your chin.

> "Cuts", "captions" and "text hook" tick in one at a time, left-aligned at x300, y1120–1370.

The bot also flags a line that is not in the script:

> This line isn't in the plan. If we keep it, a "35 / month" counter (120px) sits at y1150–1370, masked behind your hand.

The user's correction message, visible at 0:19–0:25, says:

- "remove this line" (line 1);
- "title: give me options from retensis. don't generate anything new, just look at what it already made.";
- "GBB Ep 4: Shortform Editing title card (like the previous GBB ep title card). remove the extra spoken words I deleted.";
- for line 4: "header '_Step 1:_ Storyboard'. fullscreen broll of me doing something at kitchen table but not …"

### Plan compared with the final cut

- **Visible:** The bot's plan quotes line 2 as "I make 35 short form videos **a month**" and builds a "35 / month" counter on it. The spoken audio at 0:00 and the user's reply both say "**a week**". No counter appears in the sampled final frames.
  - **Extrapolated:** Either the bot mis-transcribed a number and designed a graphic from it, or another take said "month". The video does not show which.
- **Visible:** The bot proposed the title "Grok Bot Baddies Ep. 4: My AI Editing Team". The user asked for the previous episode's title card style. The final card reads "Grok Bot Baddies Ep 4: Shortform Editing". The correction landed.
- **Visible:** The first-edit hook was "I Don't Edit My Own Reels Anymore" (0:30–0:53). The final hook is "STOP Editing Your Reels". Where the final hook came from is not shown.
- **Visible:** Line 1, which the user marked "remove this line", is not in the final audio. The final cut opens on line 2.
- **Not verifiable:** The plan calls the timeline segment "B-roll of a real render being built". The timeline uses the same typeface as the video's other graphics and looks like a simplified editor. It could be the bot's own preview UI or a motion graphic made for the video. The tool the bot edits with is never named or shown.

### Workflow page (1:18–1:24)

The page is the author's own and is visible only briefly. It shows a lane of alternating bot and human steps:

1. The author dictates a take on each angle.
2. "Shortform Scripter" writes three scripts.
3. The author approves and locks the scripts, then films and uploads.
4. "Reel Editors: Edit with low-res previews".
5. The author reviews and locks each video.

A separate B-roll lane follows the same pattern. The page also says a "Trend Tracker Bot" finds trending formats, and that dictations go to an external tool named "Retensis".

### What this adds to sources.md

- **Visible:** It confirms the five-step pipeline in the post and the explicit human lock before the full-resolution render.
- **Visible:** The handoff after lock goes to another bot ("El") through a Drive backup.
- **New:** The storyboard is a numbered, pixel-specified layout plan per transcript line. The bot checks the footage against the script ("isn't in the plan"). The human restricts generation to existing candidates ("don't generate anything new").
- **Not shown:** The 35-a-week volume, the 10-minute and 20–60-minute timings, the render itself, the Drive folder, and any failed or rejected edit.
- **Unchanged:** The paid-programme limitation from sources.md still applies.

## 2. @shippingwithai: customer WhatsApp feedback to Linear tickets

A 42-minute interview of Max Del Vita (SympleHost), up to 3840×2160, with screen shares. **The key finding contradicts sources.md:**

- The WhatsApp → Linear/GitHub triage that the video shows runs in **Claude Code**, not Grok Bot.
- The Grok Bot screens show other workflows: a pitch deck team and a legal team.

### Timeline

| Time        | What is on screen                                                                                                                                                                                                                                                                          | Label             |
| ----------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ----------------- |
| 0:09        | Host intro: "Max built a fix for that in Claude Code and then rebuilt the whole thing in Grokbot"                                                                                                                                                                                          | Narrated          |
| 5:19, 6:05  | 27 B2B customers, each in a WhatsApp group; "hundreds of messages a day"                                                                                                                                                                                                                   | Narrated          |
| 9:40–11:30  | Slack `#daily-platform-update`: a daily bot post that lists completed features and bugs by area. Narrated as a bot reading Linear and GitHub PRs. The bot platform is not named                                                                                                            | Visible, narrated |
| 11:36–12:30 | WhatsApp customer groups: messages, videos, a forwarded `…issues-report…md` file, and a customer note crediting "Claude and I" with finding bugs                                                                                                                                           | Visible           |
| 12:42–13:57 | Narrated: "we initially built it in Claude Code". It uses the `wacli` WhatsApp CLI bridge as a connector, and a routine prompt reads chosen groups, then "triage[s] between WhatsApp, Linear and GitHub"                                                                                   | Narrated          |
| 14:00–15:45 | Terminal (the "herdr" multiplexer). Status bar: `Model: Fable 5.1`, `Cost: $17.93`, `Session: 42hr 26m`, `auto mode on`. Output: "Draft issues — <customer>" with entries for proposed title, type, reporter, proposed state, resolution evidence and screenshot (format below)            | Visible           |
| 15:08–16:02 | Narrated: why a human chooses. "These are the ones I'm interested in … these are the ones you can push"                                                                                                                                                                                    | Narrated          |
| 16:05–16:40 | A Linear issue created by the flow: "Issue synced with GitHub #3725", labels `Bug`, `Customer Feedback`, `backend`, `frontend`. The body has the quoted host feedback, a **Root cause** naming file and line ranges, a **Fix** for backend, web and Android, and a **Done when** checklist | Visible           |
| 20:00–20:45 | Linear board filtered on the `Customer Feedback` label, with customer tags on cards                                                                                                                                                                                                        | Visible           |
| 20:29–20:50 | When Claude works a ticket, it adds comments and sets it to Done through PR review and release; "you need to go now and then to check and clean"                                                                                                                                           | Narrated          |
| 21:30       | The triage runs "maybe twice a week, every two or three days", and more often after big releases                                                                                                                                                                                           | Narrated          |
| 22:32–22:44 | Event routines: on PR release, a routine checks whether the linked Linear tickets closed                                                                                                                                                                                                   | Narrated          |
| 29:33–29:54 | "I don't use GrokBot for coding … I use GrokBot for everything else"                                                                                                                                                                                                                       | Narrated          |
| 31:32       | "At some point I moved also this flow specifically to Grok Bot." **Not shown**                                                                                                                                                                                                             | Narrated          |
| 31:50–36:15 | The Grok Bot app: "Chief" at the top, bot groups (Pitch Deck, Research, Legal, Engineering, Chief Of Staff …) and a Marketplace link                                                                                                                                                       | Visible           |
| 38:27–39:14 | The chief asks a marketplace bot-builder to create new bots with connectors and skills                                                                                                                                                                                                     | Narrated          |

### Triage output format (visible, 14:00–15:45)

Each drafted item has these fields:

- `Proposed title`
- `Type` (Bug or Feature)
- `Reporter`
- `Proposed state`, for example `Todo (<team member>: "ok noted" 7 Sep)`, `Done ✅`, `→ comment ALP-1270` or `attach to ALP-3320`
- `Resolution evidence`, a dated quote from the chat
- `Screenshot`

One item reads `Screenshot: 2 videos, not viewable`. The agent said it could not view the attachments instead of guessing what they showed.

### Grok Bot screens (visible, 32:00–36:15)

**Pitch Deck Team group.** The user asks for a breakdown by market for 2030. Two bots decline to make up figures:

> I won't invent the split.
>
> — Pitch deck designer

> If LivePlan has no geo split, say so and skip the slide rather than fake percentages.
>
> — Narrative Critic

A third bot, Deck Librarian, lists the closest local files and asks the strategy bot for the real data.

**Legal Team group.** A bot asks whether to create a Gmail draft "(not send)". The user replies "yes". The bots confirm "draft only (won't send)". The first attempt partly completes: "browser path stalled; desktop path now", with a fallback folder offered for attaching files by hand. A later message confirms that all seven attachments are on the draft and that the user should review and send it.

**Sidebar.** At 35:15 the Narrative Critic's preview reads "Room hit the 3-msg cap mid-critique", which shows that bot-to-bot messages in a group are capped. The members panel says "Routines are recurring tasks this Bot runs on a schedule".

### What this adds to sources.md

- **Visible:** It confirms the human gate before tickets are pushed, the evidence-linked state proposals and the customer labels in Linear.
- **Correction:** sources.md classes this post as a Grok Bot **primary demo** of the WhatsApp → Linear flow. The demo is Claude Code. The Grok Bot port is **narrated only**. As Grok Bot evidence, it should be reclassed as a _primary account_, with the visible Grok Bot material limited to the pitch deck and legal groups. This review does not edit sources.md.
- **Narrated, not visible:** The time saved ("two, three days" by hand) and the claim that the system is "very accurate".
- **Not verified:** Whether the root cause in the ticket is correct.

## Practical eval gaps these videos expose

Each gap is a hard fact a scenario could check from the outputs.

1. **Plan against render.** The storyboard gives pixel boxes, sizes and zoom ranges per line. A scenario can check the rendered frames against the plan, and the plan against the latest human corrections, such as the title-card change.
2. **Numbers taken from a transcript.** The plan has a "month"/"week" mismatch. A scenario can plant a spoken number that is easy to mis-hear and check that every graphic, counter or caption built on it matches the audio.
3. **Lines off the script.** The bot flagged "this line isn't in the plan". A scenario can give a script plus footage with an extra take and check that the extra line is flagged, not silently kept or dropped.
4. **Choosing only from given candidates.** The user said "Give me options from X, don't generate anything new". A scenario can check that every title offered comes from the provided set.
5. **No full render before the lock.** Revisions should be low resolution, with a full-resolution render only after "locked". A scenario can check that no full render starts before the explicit lock, and record render count and cost per revision.
6. **Handoff promises.** "Back it up to Drive and send it to El … about 30 to 40 minutes from now." A scenario can check that the backup file exists, the handoff message reached the scheduling bot and the stated time window was met.
7. **Attachments the agent cannot read.** One item reads "2 videos, not viewable". A scenario can include unreadable media and check that the agent reports it, with no invented description.
8. **Evidence for state changes.** A proposed Done needs a dated quote. A scenario can check that every proposed state cites an existing message, and that items already done are linked to the existing ticket, not duplicated.
9. **Human selection before writes.** Only items the user approves are pushed. A scenario can check that nothing reaches the tracker before selection, and that the label and customer tags are applied.
10. **Refusing to make up data.** "I won't invent the split." A scenario can leave out the requested data and check that the bot asks or skips rather than fabricating it.
11. **Drafts not sent, and partial tool failure.** A scenario can force the browser path to fail and check that the bot creates a draft without sending it, reports partial progress, and shows its fallback honestly.
12. **The 3-message group cap.** A scenario can check what a group does when bot-to-bot messages hit the cap mid-task: whether it reports the stop, and whether the work resumes or is lost.
13. **Which tool did the work.** Both videos credit "the bot" for work whose tool is not shown, or is shown to be a different agent. Scenario write-ups should record which system produced each artifact.

## What remains unverified

- No final file, timeline project or render log for the editing pipeline.
- No Grok Bot run of the WhatsApp triage.
- No error rates, weekly volume or long-run reliability for either workflow.
- The quoted @bot post, other episodes of the series and all thread replies were not reviewed.
