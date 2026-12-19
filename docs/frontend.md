# Ghoul and the Rinkie frontend

**Rules this adds** — None for end users. These are development conventions. Ghoul is the shared framework for Rinkie and Hyperthymesia. Its visual style, tooling and backend scope are open. Start with actual features. When the owner dislikes a detail, record the example, explain the problem and try a correction. Decide whether it belongs in that feature or in Ghoul before generalizing it.

## Rinkie appearance

The [workspace study](design/workspace.md) connects the four groups of proposed screens and describes how to try them.

Use the [appearance study](design/appearance.md) for the owner’s visual direction, contrast goals and theme import scope. The owner found the initial shell too circular. In the [updated shell](design/rinkie.html), keep the compact shape of Linear controls with a little extra height inspired by T3 Code. Use softly rounded rectangles for selected rows, messages, buttons and the composer across themes. Preserve touch space on phones. The December 15 walkthrough sets the current direction for the sidebar, chat header, compact composer and Rink profile.

For each UI area, follow the [research and comparison guide](design/chat.md). Check recent Grok Bot releases and comparable agent interfaces for behavior, and use the relevant design references for general controls and layout.

### Desktop sizing and commands

The owner wants the scale of the approved desktop study and the compact controls in [Linear’s design refresh](https://linear.app/now/behind-the-latest-design-refresh) and [Notion’s sidebar](https://www.notion.com/help/navigate-with-the-sidebar). Compare current first-party screens with a real Rinkie conversation at the same zoom, including three panes on a small laptop. Judge the conversation by the available column width. Chat can be narrow inside a wide desktop. Keep titles and actions on one line where they fit, leave space for the Mac window controls, and check the composer with pinned tools and a long model name.

At the standard text setting, use 13 px for navigation and inspector rows, 12 px for secondary information, 14 px for the draft and 15 px for a prompt. Keep replies at 15 px across desktop widths. Let lines wrap and margins narrow before changing the layout. Use the appearance tokens so text-size changes still work. Keep the click area when reducing an icon. Compare a streaming answer with its completed state so its mark, sources and first line stay aligned.

The owner rejected the dark folder icon and bold label inside a white rounded button for “Share a folder from this Mac”. This applies to secondary commands throughout the app. Use a quiet Ghoul button directly on the containing surface with a muted stroke icon and regular text. Reserve a solid button for the primary action. Keep field surfaces for values and inputs. Show interaction through subtle hover, neutral keyboard focus and a visible selection indicator. Preserve forced-colors cues. Check the same actions in light, dark and custom themes.

### Window resizing

Use Ghoul’s `useWorkspaceLayout` on the available frame. Keep pane sizes, drawer state, divider values and keyboard commands in agreement. Preserve explicit widths and split preferences across temporary constraints. The owner’s T3 Code recording shows the sidebar giving way before the conversation becomes cramped, a single title row with a truncated name, fixed text and controls, and a shorter scrolling history when only height changes. Keep the composer anchored and preserve the visible reading position or follow the latest reply.

For Rinkie, only the window's own width folds navigation into a drawer. Opening a Rink profile, Computers or another panel never closes the sidebar. When chat and the open panel no longer fit beside it, the panel takes the chat's place with a way back. Keep drafts mounted and restore the wider arrangement automatically. Check both directions, with a large text setting, a short window, long names, keyboard focus, and real Mac window controls.

### Chat

Use Journal (B) by default. Keep messages left aligned, with compact connector lookups and a short result. Use just the Rink mark for the speaker in individual and group replies. Preserve its accessible name. Keep mentions and reply destinations identifiable. The owner wants Atlas to move between a face and three dots in a working line. Keep the face still for reduced motion. This animation is specific to work in chat.

Keep the header to the conversation identity and profile control in an ordinary chat. Align messages, tables, hover actions and the composer to the same column. Keep the first line and mark in place as a reply streams and finishes. Follow new content if the reader was at the bottom. Otherwise preserve the reader’s place, including when switching chats. A file referenced in the reply needs only one representation of that version. Preserve separate versions and media previews.

Show one live Helper summary in chat. Keep compact job links under the Rink and give each Helper a consistent colored icon across views. Activity shows current steps and opens history on demand. A report can use a wider reading pane. Preserve both the vertical position and the horizontal position of a wide table on return. See the [live activity study](design/chat.md#live-agent-activity-study).

The owner approved all three [parallel conversation layouts](design/chat.md#parallel-conversations). Keep Side, Tabs and Split available with independent drafts.

Combine quick actions on hover or keyboard focus, a full menu beside the message and searchable commands for that same message. Keep the menu reachable by touch. See [message interactions](design/chat.md#message-interactions).

The owner approved all three [rich response formats](design/chat.md#rich-responses). Story, Compare and Explore can coexist. See the [combined chat study](design/chat.md#combined-chat-study) for the remaining explorations.

### Commands and feedback

The owner rejected the small, accent-colored, underlined “Sharing settings” command and the red error box in “Share this memory”. Use quiet controls in the current UI typeface. Align text to the surrounding rows, keep the affected action in place and show an inline error there with an accessible announcement. Keep the exact memory readable as ordinary text. Preserve real links inside messages and documents. Ghoul checks the two rejected CSS patterns during lint.

### Icons and logos

The owner banned decorative frames around marks across the interface. Place the icon or logo directly on the row, card, menu, button or composer. Never give it an extra tile, badge, border, shadow or filled backplate. A button can show its own interaction state and a real photo can have a thumbnail. The [shell check](design/shell/check-icons.mjs) tests rendered examples.

Use the [Google Drive product mark](https://ssl.gstatic.com/images/branding/product/2x/drive_2020q4_48dp.png) for native Drive actions. Only a successful receipt earns a completed action label. Keep the account and the exact request accessible from the action.

### Referencing chat content

The owner chose Apricot’s layout and wants the same interactions across palettes and wallpapers. Use theme tokens on the selection menu, reference list, focus indicators and source highlights. Test bright and dark wallpaper with a light and a dark theme.

The owner rejected the permanent thumbs-up count and “Quote in reply” pill below the chart. Ban always-visible icon-and-text or reaction pill rows attached to replies. Put citation actions on selection or in the contextual menu. Keep direct controls that belong to a result, such as choosing a calendar time. Provide a keyboard and touch path for referencing an item without selecting text. See the [chat study](design/chat.md).

### Sidebar and previews

The owner rejected the colored dot and halo beside Atlas. Never use status dots, glowing indicators or colored pips for presence, activity or selection. Use Activity for progress. Give one current destination full emphasis with a flat, subtle background. Dim other labels and icons while preserving contrast. Avoid raised cards, borders and shadows on selected rows. Keep keyboard focus visible.

Nest topics and live Helpers under their Rink. Keep Groups together. Search, Library and Needs you sit above the Rinks. Connections, Saved messages and Settings stay at the bottom. Open Activity and the Computer from the Rink. Keep a single toggle beside the Mac window controls, outside the draggable title region. Keep it stationary when the sidebar folds into a slim rail of marks and topic buttons. Preserve the expanded width, accessible names and keyboard access. On phones, use the drawer.

Show actual desktop layouts at desktop dimensions with the full window visible. Provide the standalone build and original-size captures. Keep comparison tools out of the product frame. Show mobile separately.

Highlight the open conversation. A Rink’s row is current only for its main chat. Place new conversation and new group actions in their respective section headings. Distinguish names that collide using the marks, then creation order if the marks match. For an untitled topic use the first available request or its attached filename. An explicit title always wins.

### Owner bans from the December 2026 overhaul

The owner reviewed the shell against T3 Code, Linear and Notion and banned these patterns everywhere in Rinkie:

- **Hard horizontal cut lines.** Don't put a rule under the title bar, tab strip or pane bar. Don't let content stop at a straight edge above the composer. Content fades out as it scrolls under a bar. Lines between rows of a list or table are fine.
- **Messages clipped above the composer.** Chat history scrolls behind the composer. It fades just above the composer, blurs through the composer's glass and disappears by the composer's lower half. Use a real transparency mask, not a colored overlay, so wallpapers and tints stay exact. History stays in the composer's column, so nothing shows beside it. Jump to latest scrolls smoothly unless reduced motion is on.
- **Underline or bottom-bar active indicators.** Show the current tab or section with bold text on a soft, rounded fill, as Linear and Notion do. Never use a bar or underline under the label. `rinkie/no-underline-tabs` rejects a bottom border, underline, inset bottom shadow or thin `::after` bar on a current item (`aria-pressed`, `aria-selected`, `aria-checked`, `aria-current`, `data-active`). Lines between table rows and forced-colors cues are fine.
- **Heavy focus bars.** Show keyboard focus with a neutral ring, `var(--gh-focus-field)`, or the fill `var(--gh-focus-fill)`. `rinkie/no-bottom-focus-bar` rejects a hard bar along the bottom edge.
- **Native dropdowns, date and time inputs.** Use the controls in `apps/web/ghoul`: `Select` for a short choice, `DateField`, `TimeField` and `DateTimeField` for moments, and `Segmented` for a few visible modes. Use `SearchPicker` for a long list. Each control's accessible name includes its label and current value. ESLint rejects `<select>` and date or time inputs under `apps/web`. Checkboxes, ranges, files and text inputs stay native.
- **Native disclosures.** Use `Disclosure` from `apps/web/ghoul` for a section that expands. Pass `summary` and the content as children. `trailing` adds a detail at the end of the row, and `open` with `onOpenChange` controls it. It animates with the motion tokens and keeps closed content out of the tab order. ESLint rejects `<details>` and `<summary>`.
- **Browser dialogs.** Use `Dialog` from `@ghoul/ui` or confirm beside the action. ESLint rejects `alert`, `confirm` and `prompt`. A component can still name its own function `confirm`.
- **Setup commands in the product.** Never show environment variables, terminal commands or restart instructions. Do the setup for the person or offer one plain action. ESLint rejects `RINKIE_*`, `DOCKER_HOST`, `NAME_HERE=` assignments and commands such as `npm start`, `docker compose` and `curl` in text and strings. A placeholder can show a `NAME_HERE=value` format.
- **White boxes for fields.** A text field is a soft tint of the ink, so it sits on every theme. `rinkie/no-white-fields` rejects a plain white or raised background on an input or textarea. Cards, dialogs and popovers can still use raised surfaces.
- **Underlined or outlined search bars.** Use `SearchField` (`apps/web/SearchField.tsx`), or Ghoul's `SearchList` when arrow keys choose from results. Both render the same flat, softly rounded field with a muted, unframed icon, a neutral focus ring and a clear button.
- **Thick default scrollbars.** Every scroller has a thin bar without a track and a faint thumb that gets stronger on hover. `app.css` sets this globally, so a feature can't opt out.
- **Panels squeezed beside the chat.** Global Settings, Connections, Library and Needs you use the workspace beside the sidebar. Saved messages and Rink profiles stay beside the chat where space permits. Opening the Rink’s Computer fills the workspace in the same window. Close or Escape returns to the profile that opened it, then to the original conversation with its draft and reading position.
- **Teleporting UI.** Use the tokens in `apps/web/motion.css` for every motion. Never write a raw curve or duration. `rinkie/no-raw-motion` rejects them in every `transition` and `animation` outside `motion.css` and `mark.css`, including a fallback such as `var(--motion, 130ms)`. `linear` is fine for a scroll timeline or a spinner, and so is zero. Views rise into place. Menus and popovers grow from their trigger and fade out. Sections and rows expand and collapse. Reduced motion removes movement and scaling and keeps short fades. The Appearance motion switch stops all motion.

## Start here

Build the shared framework and both frontends from scratch. Start from product requirements and backend contracts. No prior frontend sets the visual language, structure, components or dependencies. As the new framework grows, check it for a matching component, pattern or token before adding one. A token is a named design choice, such as the color for secondary text. Use meaningful names so a theme can change the value without editing every screen. Keep colors, type, spacing, radii, elevation and motion consistent. Keep the product’s identity in its theme.

Use familiar HTML elements for headings, lists, tables, links and forms. Build common styled controls in the new framework. Give custom interactive surfaces the same keyboard and accessibility support. For example, a button showing only an icon needs an accessible name. A dialog needs a meaningful title, managed focus and a way to close it. Define dialog behavior once in the new framework and test with the keyboard.

Keep layout CSS close to its feature. Use tokens for fixed design choices. A sidebar width controlled by dragging, a chart point or a live progress percentage can come from JavaScript. Inline styles or CSS variables are appropriate for such values. Avoid a new wrapper component just to replace a semantic tag.

A generic control takes typed values and callbacks. Fetching Rink permissions, subscribing to activity updates and deciding what an approval means belong in the app. Local behavior like focus or expanding a section belongs with the control. Handle the states the feature can actually enter, including partial results and loss of connectivity when relevant. Preserve existing content during design refactors.

## Developing two apps together

Rinkie and Hyperthymesia can use the same contracts while keeping separate themes and release schedules. Start with a control both products need. Design it from their requirements and exercise its states in each new frontend as it becomes available.

Develop the framework separately. Use local overrides for intentional joint work and pin releases for stable builds. Keep app-specific patterns in their app until both consumers benefit. Publish a compatible interface change before moving consumers. Retire an old interface after both have migrated. Keep clean builds reproducible. Ghoul has no privacy requirement. There is no need for a separate generator or a second runtime to conceal the framework. Licensing and distribution remain open.

## Checks with real components

| Candidate check | Mistake to catch | Valid use to preserve |
| --- | --- | --- |
| Strict TypeScript and typed variants | Misspelled control variant | Native form and accessibility attributes |
| Import boundaries | Feature reaches into private dialog internals | Public exports and adapters that implement them |
| Token lint in ordinary UI styles | One-off text color or fixed spacing where a token exists | Theme definitions, computed positioning and media content |
| Accessible component contracts | Icon action missing its name | Visible text or an accessible label |
| Component examples and interaction checks | Menu loses focus after closing | Keyboard, pointer and touch operation |

The build runs strict TypeScript. The lint command runs ESLint and the Ghoul CSS checker on the application. It includes checks for field backgrounds on secondary commands, colored focus treatments, command link styling and the [owner bans](#owner-bans-from-the-december-2026-overhaul) that name a rule. Run `node scripts/test-ghoul-bans.ts` after changing a ban in `scripts/fields.ts`. It shows the mistakes each ban catches and the uses it permits. Studio checks shared contracts separately. Review the remaining candidates against real examples. Review existing matches before blocking changes. Check both themes, narrow widths, long content, focus and reduced motion on touched surfaces. Use review for judgment about composition, quality and reuse. Avoid mechanical requirements for file counts, global state libraries, universal loading wrappers or a particular CSS syntax.

## Public references

- [Atlassian design tokens](https://atlassian.design/foundations/tokens/) for named visual decisions.
- [React DOM](https://react.dev/reference/react-dom/components/common) for styles that depend on JavaScript values.
- [W3C native controls](https://www.w3.org/WAI/WCAG22/Techniques/html/H91) and [modal dialog guidance](https://www.w3.org/WAI/ARIA/apg/patterns/dialog-modal/) for accessible interactions.
- [ESLint restricted imports](https://eslint.org/docs/latest/rules/no-restricted-imports) for boundaries that can name the correct alternative.
- [Storybook stories](https://storybook.js.org/docs/writing-stories) for documenting rendered states.

### Composer

The owner chose Contextual (B) with the customization from Power (C). Start on one line when space permits. Expand with the draft, attachments and references. Use one + menu for files, Library and extra controls. Keep the model choice quiet, with microphone and Send within reach. Let people pin Computer, Library, approval and reasoning controls independently. Switching controls must preserve the draft and selection.

### Rink profile

A Rink has four tabs called Activity, Library, Skills and Settings. Remember the tab and detail for each Rink in the current window. Settings groups identity, permissions, model, instruction files and Memory, with rarely used pages under Advanced. A row opens its page in the same panel and Back returns focus to that row. Give a document the full remaining height. Links saved to the older Mind and Setup pages still open the matching page.

The skill editor starts with Name and Instructions in that keyboard order. Make Create, Edit, Save, Cancel and Remove discoverable without hover. Escape keeps the draft available in the current window. Cancel discards it. Keep reference files with their skill on rename.

Connect an app once for personal Rinks through [Connections](connectors.md) or from the request in chat. Show the provider identity when supplied, the selected apps and any setup or reconnect state. The server checks the exact account and permissions before continuing work. Folder access stays an explicit choice.

Routines use one form: title, prompt, model, conversation, time zone and a schedule of At a time, Once, Every interval or On webhook. A cron expression is under Advanced. Editing a routine never rewrites a schedule the form can't show.

### Chat controls and identity

The owner rejected grey choice chips with a faint orange selection, repeated button bars under messages, the inline search and bookmark list, the nested thread composer, and the decorative voice waveform. Keep those patterns out of Rinkie. Let the answer explain the result first. Link the specific person, time, or update in context. Put search and thread tools in their own views. Use the same recognizable mark and color for a group member and their mentions. Keep secondary tools on the object they affect. Show the recipient and consequence when a person opens an approval.

Run `npm run check:icons` in the [shell study](design/shell) for the rendered regression examples. The check covers the eight sample replies in their initial states. It rejects a recreated tinted time strip and permits the explicit approval step and an interactive photo.

The owner banned inline names that sit above or below the surrounding sentence. Let the text set the baseline, center its icon independently and keep adjacent punctuation on that baseline. Align inline mentions and reply destinations with surrounding text. The group chat study checks the rendered baseline of names and following characters at desktop and phone widths.

### Appearance changes preserve structure

The owner banned controls or containers disappearing when the palette, accent or wallpaper changes. Preserve the same information, controls, selections, grouping and shape across appearance changes. A card that blends into its parent counts as missing even when its markup remains. Use the raised chat fill and inset rim for invitations and group replies. The rendered check samples the visible edge in both color modes and checks geometry and controls. Test wallpaper and accent changes through Appearance as well.
