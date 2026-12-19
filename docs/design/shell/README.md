# Rinkie shell study

**Rules this adds** — The owner chose Focus for sidebar rows and Journal for conversations. Atlas animates while working and the icon identifies completed replies. The sample conversations, brand marks, local controls and visual styles are for comparison. No AI, device control, upload or account connection is active.

The study opens in a new Atlas chat. Main chat returns to the sample conversation. Computer, model and approval selectors illustrate per-chat choices without changing any actual permissions or connecting to a provider.

Open [the standalone study](../rinkie.html) in a browser. Apricot opens first for this comparison. Switch styles in Appearance or append #Apricot, #Graphite, #Alpine, #Neutral, #Atmospheric or #Colorful to the file URL before loading. Appearance accepts local wallpaper and switching presets restores their respective backgrounds. Drafts and messages live in this tab. Local images get thumbnail previews. Other files show their names. Nothing is uploaded. Reload to reset. The earlier [appearance experiment](../appearance.html) separately covers VS Code theme imports.

In Appearance, compare All, Rink marks, Text only and Tools independently from desktop spacing. Tight, Compact and Relaxed use 28, 30 and 32 px rows, with 2, 4 and 6 px pane gaps on wallpaper themes. Neutral keeps its flush divider. The study starts with All icons and Compact spacing.

Under Appearance → Sidebar → Chat rows, Compact keeps the original single line. Device adds the computer and activity or age. Details adds the topic and model. Focus is the default and expands only the current conversation. Change the computer or model in the composer to see the corresponding row update.

Run `npm ci` and `npm run build` here to type-check and rebuild. The versioned Ghoul UI package was packed from the independent Ghoul workspace to keep clean builds reproducible. Replace the package with a stable shared release once available. This study makes no changes to the shared package.

## Images and icons

Photos served by Unsplash, resized and bundled for offline use. [Kyoto](https://images.unsplash.com/photo-1493976040374-85c8e12f0c0e), [Fuji](https://images.unsplash.com/photo-1490806843957-31f4c9a91c65), [Tokyo](https://images.unsplash.com/photo-1524413840807-0c3cb6fa808d), [night](https://images.unsplash.com/photo-1519681393784-d120267933ba), [lake](https://images.unsplash.com/photo-1470770841072-f978cf4d019e). App marks via Simple Icons. Interface icons via Lucide. See [dependency notices](notices.txt).

## Chat comparison

Open Return fare and choose Check fare again to see the animated transition. Hotel reply, Team calendar, Launch deck and Customer feedback demonstrate local connector interactions. Select Atlas and open Appearance → Conversation → Chat layout. To start directly in the sample conversation, append `?chat=Inline`, `?chat=Journal` or `?chat=Split` before the theme hash. See the [research notes](../chat.md). The example results are local fixtures. Google product marks from [Gmail](https://ssl.gstatic.com/images/branding/product/2x/gmail_2020q4_48dp.png) and [Google Calendar](https://ssl.gstatic.com/images/branding/product/2x/calendar_2020q4_48dp.png).


## Journal visual study

These three presets explore the same interactions. The [Dayflow chat](https://dayflow.so/images/syw-chat-1128.webp) and [weekly report](https://dayflow.so/images/syw-weekly-1128.webp) informed Apricot’s soft backdrop, illustrated itinerary and multicolor chart. Graphite takes cues from [Linear](https://linear.app/agents) for compact typography, inline app controls and narrow borders. Alpine uses landscape photography with a serif voice for the user. The Mount Fuji sunrise illustration is original. The owner chose the Apricot layout and wants it to support custom colors and wallpapers. See the chat study for referencing results.

Run `npm run check:icons` with Chrome installed to rebuild the study and check rendered icon treatments. The test also recreates the rejected nested logo frame in memory and verifies that real photo thumbnails pass.

## Composer comparison

Use Appearance → Conversation → Composer to switch between Minimal, Contextual and Power with the same draft. For a direct link, use `?chat=Journal&composer=Power#Apricot` or substitute another layout name. Contextual opens first in this study. Press Cmd+/ or Ctrl+/ in the editor for options. Use arrow keys to navigate and Escape to return. Device, model, approval and reasoning choices are local simulations.

## Live activity

Choose Atlas. Journal is the default. Each shortcut under Atlas opens the corresponding job on the right. Expand its history for earlier steps or deselect the job for combined history. Compare other layouts under Appearance → Live activity. Try `?activity=Branches#Apricot`, `?activity=Journal#Apricot` or `?activity=Monitor#Apricot`. The Atlas update opens and closes the work alongside chat. On narrow screens, open it to see the helpers. Select a search for controls or use the two tabs in Monitor. Click Replay on a completed or stopped search. The global Activity and Computer panels share the same simulated state. Times, availability and browser content are illustrative. No bookings or network requests are made.

Contextual is the selected composer direction. Appearance → Pin to composer exposes Computer, Library, Approval mode and Reasoning independently for this tab.

## Atlas profile study

Choose Atlas in Journal activity. Inspector is the selected default. Use the compact Inspector (B) for Activity and Library. Expand Mind and Setup into the two-column workspace from C on desktop. On narrow screens, open details in a single column. Use Appearance → Rink profile to switch between Profile, Inspector and Adaptive. Direct entry points include `?profile=Profile`, `?profile=Inspector` and `?profile=Adaptive&tab=Mind`. On phones open the Atlas mark in the header. Select Mind → SOUL.md to edit the example. Save in preview updates Current context and Change history in the same tab. Reload resets all changes. The prototype has example data for Atlas only. The confirmed profile scope in the [plan](../../plan.md#rink-profile) extends beyond these sample interactions.

## Expanded instruction editor

Open `?profile=Inspector&tab=Mind` on desktop. Choose a filename, use Left and Right while a filename has focus, or open Browse for all files and knowledge. Drag the left divider, use its arrow keys, or double-click to reset. Read renders the current draft as Markdown with raw HTML escaped and remote images represented by their descriptions. Edit returns to the source. Cmd+S or Ctrl+S saves within this preview.

The design references T3 Code’s [overflowing tabs](https://github.com/pingdotgg/t3code/blob/main/apps/web/src/components/RightPanelTabs.tsx), [panel separator](https://github.com/pingdotgg/t3code/blob/main/apps/web/src/components/preview/RightPanelResizeHandle.tsx) and [Markdown preview](https://github.com/pingdotgg/t3code/blob/main/apps/web/src/components/files/FilePreviewPanel.tsx).

## Parallel conversations

Open Atlas → a search in Activity → Open conversation, or use Parallel chats in the chat header. Try `?parallel=Side#Apricot`, `?parallel=Tabs#Apricot` and `?parallel=Split#Apricot`. Change layouts in Appearance → Parallel chats without losing drafts. Each example keeps its own editor, attachments and sent replies for this tab. Cite in main chat inserts a reference. Click a sent reference to reopen its discussion. Closing the view leaves the searches running. The two trip conversations are fixtures. No messages are delivered to a model.
