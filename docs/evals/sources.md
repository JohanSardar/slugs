# Grok Bot practitioner evidence from X

**Rules this adds** — None. This is research for writing eval scenarios. It sets no product behavior. The machine-readable version is [sources.json](sources.json). Its `standards` list separately names the external standards and vendor documents that eval cases cite; those are not X evidence.

Checked 13 Dec 2026. Grok Bot launched in beta on [11 Aug 2026](https://x.com/bot/status/2087224798078517251), so no one could have used it for more than four months.

## Method

1. Public web searches found candidate posts and X Articles.
2. Each status was fetched from the public FxTwitter API to confirm the handle, display name, date, text, Article body and media types. No logins were used.
3. Each source was classified by what it can prove. Attached videos and images were **not** watched, except the videos in two posts, @ashnichrist and @shippingwithai, which [media-review.md](media-review.md) reviewed. Their timestamps below are offsets into the video, labelled **visible** (on screen), **narrated** (said, not shown) or **extrapolated** (the reviewer's inference). Thread replies were not fetched.

| Class | Meaning | Weight |
| --- | --- | --- |
| Primary demo | The author ran the workflow and shows concrete steps, with media or a screen share that shows Grok Bot doing the work. A demo of the same workflow in another tool does not count | Strongest |
| Primary account | First-person and concrete, but Grok Bot is not shown doing the work: text only, or only narrated in a video | Good |
| Insider | Written by Grok Bot, Cursor or SpaceXAI staff. Concrete but conflicted | Good for mechanics, weak for outcomes |
| Vendor | Published by X (@XCreators) or by an add-on vendor about its own integration | Mechanics only |
| Guide | Prescriptive how-to. Outcomes mostly not shown | Scenario ideas only |
| Secondhand | Retells someone else's use | Pointer only |
| Promotional or hypothetical | Capability hype or extrapolation, such as an "AI hedge fund" | Not evidence; useful for negative scenarios |

Grok Bot staff and X staff wrote most of the detailed posts. Almost every outcome number is self-reported.

## Strongest evidence by scenario

### Video

- [@ashnichrist](https://x.com/ashnichrist/status/2118079578786681002), 4 Nov, **primary demo**, video watched. The author is Director of Video & Audience at Arkaea Media and says at 0:00 (narrated) that they make 35 short videos a week. The video shows:
  1. **Storyboard** (0:11–0:25, visible). A bot maps numbered transcript lines to on-screen elements with pixel geometry and flags a spoken line that "isn't in the plan".
  2. **Correction** (0:19–0:25, visible). The author removes a line and asks for title options only from what an existing tool already made: "don't generate anything new". The final title card follows the correction. Fixing the storyboard takes about 10 minutes for the two to three takes filmed a day (0:26, narrated).
  3. **First edit** (0:28–0:41). A timeline graphic shows the cuts (visible). Cuts, captions and text hook take 20–60 minutes (narrated).
  4. **Lock and handoff** (0:54–0:59, visible). After "locked. send to el to schedule for asap", the editor bot says it is rendering the full-quality final and will back it up to Drive and send it to El, the scheduling bot, in about 30 to 40 minutes. Revisions are low-resolution previews until the lock (1:00–1:17, narrated).

  *Failure shown:* The bot's plan quotes the opening line as "35 short form videos **a month**" and designs a "35 / month" counter on it. The audio and the author's reply say "a week". *Not shown:* the render, the Drive backup, the handoff, the editing tool and the weekly volume. *Limitation:* The author is in X's paid Video Kickstart bonus program.
- [@XCreators](https://x.com/XCreators/status/2118843705327026400), 6 Nov, **vendor**. Written by X staff member Ethan Ng. The workflow:
  1. Train the bot on finished videos until it can explain the editing style back.
  2. The bot proposes an edit plan and a person approves it.
  3. The bot edits with Remotion, using Cursor for motion.
  4. It cross-posts the video and reads analytics.

  They claim it edited 10 raw files in about two hours.
- [@mvanhorn](https://x.com/mvanhorn/status/2087757995325419760), 13 Aug, **primary demo**. He asked the bot by phone to cut one mention from a 48-minute YouTube video. It did so "almost perfectly in one shot."
- [@debs_obrien](https://x.com/debs_obrien/status/2087874694162600112), 13 Aug, **primary demo with failure**. Flight booking failed at the last step. The bot then edited her recording of the attempt: it removed her phone number, cleaned the audio and cut coughs.
- [@0x_rody](https://x.com/0x_rody/status/2129165674765295713), 5 Dec, **guide**. Motion graphics are written as code: each scene is a page exposing `render(t)`, and ffmpeg makes the video. Four bots hand work to each other through files.

### Coding

- [@poteto](https://x.com/poteto/status/2094457600259842065), 31 Aug, **insider**. Lauren Tan built the Grok Bot client. She reports 2,000 production PRs a month, using verification skills ("pstack") and maintaining the Grok Bot codebase while the team lands hundreds of PRs a day. On [4 Oct](https://x.com/poteto/status/2106802802567848324) she credited Grok Bot together with Cursor cloud agents and pstack. *Limitation:* There is no public PR inventory. The workflow is a combination of tools, not Grok Bot alone.
- [@shippingwithai](https://x.com/shippingwithai/status/2101668558040391755), 20 Sep, **primary account**, video watched. The post presents the SympleHost founder's customer WhatsApp → Linear/GitHub triage as a Grok Bot workflow. The screen share shows it running in **Claude Code**:
  1. A routine prompt reads chosen WhatsApp groups and triages them against Linear and GitHub (12:42–13:57, narrated).
  2. The terminal lists drafted issues per customer, each with a proposed state and dated resolution evidence (14:00–15:45, visible).
  3. The founder chooses what to push (15:08–16:02, narrated), and a pushed Linear issue appears (16:05–16:40, visible).

  The move to Grok Bot is narrated at 31:32 and not shown, and the guest says "I don't use GrokBot for coding" (29:33–29:54). They built it because feedback was being missed at 27 B2B customers (5:19, narrated). The Grok Bot screens in the same video are listed under Finance and research and under Combinations.
- [@ericzakariasson](https://x.com/ericzakariasson/status/2087258964131979423), 11 Aug, **insider catalog**. A Cursor team member's list includes coding and ops ideas: reading Datadog flamegraphs through the browser, monitoring a migration ramp and flagging conflicting PRs. None of the items link to evidence.
- [@m4lkxx](https://x.com/m4lkxx/status/2115775972536434946), 29 Oct, **guide**. The author exported their own usage and found 75% of tokens went to re-reading old chat. They also say Lingxi Li went from 15 to more than 200 cloud agents run by six bots; that claim is secondhand and its original source is not linked in the article.

### Finance and research

- [@GavinSBaker](https://x.com/GavinSBaker/status/2089379355692527813), 17 Aug, **primary account**. The CIO of Atreides Management built a podcast summarizer "in about 15 seconds," says it beats his previous setup, and estimates his AI usage is up 100x. No artifact.
- [@PaulKlayVC](https://x.com/PaulKlayVC/status/2091205064278888667), 22 Aug, **primary account**. A Begin Capital venture partner runs 18 bots. Each owns one tracking line, such as funding rounds, exits or partner theses. They run on schedules, write to one shared database and send a 7am brief. Results are not shown.
- [@shippingwithai](https://x.com/shippingwithai/status/2101668558040391755), 20 Sep, Grok Bot screen in the video (32:00–36:15, visible). Asked for a 2030 breakdown by market in a Pitch Deck Team group, one bot says "I won't invent the split", another says to skip the slide rather than fake percentages if LivePlan has no geo split, and a third lists the closest local files and asks the strategy bot for the real data.
- Guides and claims: [@JasonL_Capital](https://x.com/JasonL_Capital/status/2095271873189720134) describes a 10-bot equity research desk as a template. [@coinbureau](https://x.com/coinbureau/status/2104220767709978965) claims 24/7 autonomous trading. [@RohOnChain](https://x.com/RohOnChain/status/2091518613861826677) frames a "one-person hedge fund." None shows results. Use them for approval and spending-limit tests, not as evidence.

### Design

- [@johnbai](https://x.com/johnbai/status/2092019324797989023), 24 Aug, **insider**. A Grok Bot designer runs four bots that delegate to one another.
  - **Figma Bro** filled 20 onboarding cards from one auto-layout component, reading exact geometry through the Figma MCP.
  - **Motion God** built a localhost playground around the real animation spec, which he tuned with short comparative feedback.
  - **Experiments** built three ambient-access prototypes. None shipped as explored.
- [@mattyp](https://x.com/mattyp/status/2097083263361958087), 7 Sep, **insider**. A general bot connected to Figma built a photomosaic. When it drifted, he asked why and folded each fix into the next prompt. He then asked what it needed up front and published the result as a reusable template.

### Memory

- [@u1](https://x.com/u1/status/2089611076224901454), 18 Aug, **primary account and the most useful negative**. Over time, memory filled with temporary judgments and contradictory instructions, and answers got worse. He added fixed rules and a daily memory cleanup. Japanese output stayed poor, and he used ChatGPT to finish the diagnosis.
- [@undefinedKi](https://x.com/undefinedKi/status/2113972662506541522), 24 Oct, **primary account, more than a month of daily use**. Keep memory for rules that stay true and the chat for today's task. The loop is: run on a safe example, correct it, save it as a skill, test a second example, then make it a routine. Test runs do real work, and all bots share logins.
- [@mikepat711](https://x.com/mikepat711/status/2093075278956212652), 27 Aug, **primary account** (an X Article with no attached media). File-backed memory: the bot wrote a local script that syncs Strava and Oura every two hours into Markdown files. A Drive folder holds training plans, and a 6:45am brief follows. It keeps secrets out of chat and is told "do not invent numbers." This replaced his July setup in Claude.

### Routines and events

- [@sethjlevy](https://x.com/sethjlevy/status/2087880835173081411), 13 Aug. The bot posts weekly algebra homework to Google Classroom from his syllabus and textbook. He checks its video picks.
- [@Daniel_Farinax](https://x.com/Daniel_Farinax/status/2087501854452167103), 12 Aug. Checks Google Flights four times a day by computer use and posts to Slack.
- [@yunta_tsai](https://x.com/yunta_tsai/status/2087415205756391461), 12 Aug. Checks the calendar for reservations still needed, picks the time and books on the website. He gave instructions by voice in mixed Chinese and English.
- [@mikepat711](https://x.com/mikepat711/status/2109395926980952299), 11 Oct. All of his bots write errands to a Notion database. When he arrives at a store, an iPhone Shortcuts geofence sends a webhook and the bot alerts him to errands available there. This predates [native event triggers](https://x.com/bot/status/2127825509849743636) on 1 Dec.
- [@HouseHackerJon](https://x.com/HouseHackerJon/status/2087918054500188608), 13 Aug. He fired his dispatcher bot for being slow and making mistakes, and blames the scope he gave it. The task list from his [first post](https://x.com/HouseHackerJon/status/2087635639701573962) is in unfetched replies.

### Combinations

- **Chief of staff:** [@ColinGardiner](https://x.com/ColinGardiner/status/2098505378246074517) puts all bots in one channel with only the coordinator speaking. [@Austen](https://x.com/Austen/status/2087685264617406963) works mostly through his chief of staff. [@debs_obrien](https://x.com/debs_obrien/status/2087832375526920381) had hers audit her fleet. [@nateherk](https://x.com/nateherk/status/2089917020087210160) uses a coordinator called Klaus, keeps a ClickUp work log and adds tools through Composio.
- **Inbox to CRM:** [@daniellimae](https://x.com/daniellimae/status/2087631009097367877) had a bot read all his email and build an Attio CRM through MCP.
- **Migrating a proven workflow:** [@Sabrina_Ramonov](https://x.com/Sabrina_Ramonov/status/2094833331183759612) moved a seven-skill Claude marketing workflow into four bots, with approval before anything posts.
- **Draft, not send:** In the [@shippingwithai](https://x.com/shippingwithai/status/2101668558040391755) video (32:00–36:15, visible), a Legal Team group agrees to a Gmail draft "(not send)". The browser path stalls and the bot falls back to the desktop path, offering a folder for attaching files by hand. It then confirms all seven attachments and leaves review and sending to the user. A sidebar preview at 35:15 reads "Room hit the 3-msg cap mid-critique".

## Months of use

The evidence is thin.

- [@Michael_Fenech_](https://x.com/Michael_Fenech_/status/2124229359720358041) offers advice after "the past few months" (design the simplest workflow and test it small first) but shows no workflow.
- [@undefinedKi](https://x.com/undefinedKi/status/2113972662506541522) covers just over one month.
- The two @mikepat711 posts, six weeks apart, show one person's setup growing.
- Lauren Tan's coding practice spans about two months but comes from an insider.

No verified post follows one workflow for three months with outcomes.

## Alternatives, not Grok Bot evidence

Several workflows began in other tools or still depend on them:

- @mikepat711 replaced a July "Coach Claude" setup.
- @Sabrina_Ramonov migrated from Claude skills.
- @nateherk reuses a skill he also runs in Claude and Codex.
- @u1 used ChatGPT to fix the problems.
- The Vidmoat [MCP tutorial](https://x.com/vidmoat/status/2093106189819142172) also covers Claude Code.
- @poteto's results depend on Cursor cloud agents.
- @shippingwithai's customer feedback triage was built and shown in Claude Code. Its Grok Bot port is only narrated.

These posts show that workflows transfer between tools. They do not show that Grok Bot is uniquely capable.

## What these sources support for eval scenarios

| Scenario | Ready to model | Evidence | Missing |
| --- | --- | --- | --- |
| Short-video pipeline with storyboard review, first cut, revisions and final render | Yes | @ashnichrist (video watched), @XCreators | Final file, render log and editing tool |
| Customer feedback to tracked tickets with a human gate | Yes as a workflow, not as Grok Bot evidence | @shippingwithai (shown in Claude Code) | A Grok Bot run; error rate |
| Refusing to invent missing data, and a draft kept unsent through a partial tool failure | Yes | @shippingwithai Grok Bot screens (32:00–36:15) | Outcomes; the screens are brief |
| File-backed coaching routine with API sync, morning brief and no invented numbers | Yes | @mikepat711 | Long-run reliability |
| Memory drift and cleanup | Yes, as a failure case | @u1, @undefinedKi | Measured drift |
| Design production through Figma MCP, plus a motion playground | Yes | @johnbai, @mattyp | Independent designers |
| Chief of staff delegating to specialists | Yes | Five independent accounts | Outcomes |
| VC or equity research desk with a daily brief | Partly | @PaulKlayVC, guides | Any accuracy evidence |
| Autonomous trading | Only as a negative or approval case | Promotional posts | Everything |
| Multi-month coding at scale | Partly | @poteto (insider) | Independent and inspectable PRs |
| Cost and approval failure overnight | As a hypothetical | @Aannzzo, @m4lkxx | Real incident |

[sources.json](sources.json) lists every source with its concrete actions, claims, unverified parts, suitability and limitations. It also lists the posts excluded as tutorials or hype. [evals/cases/media.json](../../evals/cases/media.json) models the Grok Bot behaviors and failures the two watched videos show.
