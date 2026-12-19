# Frontend guide

This is the current visual and control language for Rinkie. Ghoul is the shared UI framework. Start each visual change with the approved studies below and with current Linear and Notion screens at the same window size and zoom.

## Approved studies

**Appearance.** Compact rounded rectangles a little taller than Linear. Apricot is the starting palette. VS Code themes set conversation, navigation, selection, composer, and action colors. Wallpapers, blur, and opacity are separate from the theme. Importing a theme keeps the artwork; picking an image keeps the theme.

![Appearance study](design/appearance.webp)

**Chat.** Journal is the default conversation layout. Completed replies show the Rink mark without a repeated speaker name, including in groups. Atlas moves from a face to three dots while work is in progress, and stays still when reduced motion is on. The Contextual composer is the default, with optional Computer, Library, approval, and reasoning pins. References appear on selection or from the message menu. Story, Compare, and Explore are available rich response formats.

![Chat study](design/chat.webp)

**Workspace.** Working with a Rink, managing Rinks, and managing Rinkie share one window. A Computer view includes Take over. Search uses ⌘K.

![Workspace study](design/workspace.webp)

## Layout

Use Linear and Notion for the scale of controls, labels, and spacing. Chat can be narrow inside a wide desktop. Keep titles and actions on one line where they fit, and leave space for the Mac window controls.

At the standard text setting, navigation and inspector rows are 13 px, secondary information 12 px, the draft 14 px, and prompts and replies 15 px. Use appearance tokens so text-size and density choices still work.

Only the window’s own width folds navigation into a drawer. Opening a Rink profile or another panel never closes the sidebar. When chat and the panel no longer fit, the panel takes the chat’s place with a way back. Keep drafts mounted.

Keep secondary commands flat: a quiet button, regular text, and a muted unframed icon. Do not put a dark or accent-colored icon beside heavy text on a white rounded button. Keep visible keyboard focus, hover feedback, and accessible names.

## Chat and sidebar

Messages stay left aligned. Align messages, tables, hover actions, and the composer to the same column. Follow new content if the reader was at the bottom; otherwise keep their place.

Show one live Helper summary in chat. Give each Helper a consistent colored icon. Nest conversations and live Helpers under their Rink. Search, Library, and Needs you sit above the Rinks. Connections, Saved messages, and Settings stay at the bottom.

The composer starts on one line and grows with the draft. One + menu holds files, Library, and extra controls. Microphone and Send stay within reach.

A Rink profile has Activity, Library, Skills, and Settings. Routines use one form: title, prompt, model, conversation, time zone, and a schedule.

## Owner bans

These patterns stay out of Rinkie. Lint enforces the ones that name a rule.

- No hard horizontal cut lines under the title bar or above the composer. Content fades as it scrolls under a bar.
- Chat history scrolls behind the composer and fades through a real transparency mask.
- The current tab or section is bold text on a soft rounded fill, never an underline or bottom bar.
- Keyboard focus is a neutral ring or fill, never a heavy bar along the bottom edge.
- Use Ghoul `Select`, date and time fields, `Segmented`, `SearchPicker`, `Disclosure`, and `Dialog`. Do not use native `<select>`, date inputs, `<details>`, `alert`, `confirm`, or `prompt`.
- Do not show environment variables, terminal commands, or restart instructions in the product.
- Text fields are a soft tint of the ink, not white boxes.
- Search uses `SearchField` or Ghoul `SearchList`: a flat rounded field with a muted unframed icon.
- Scrollbars are thin, with no track.
- Settings, Connections, Library, and Needs you use the workspace beside the sidebar. A Rink’s Computer fills the window; Close or Escape returns to the conversation.
- Motion uses the tokens in `apps/web/motion.css`. Reduced motion keeps short fades only.
- No decorative frames around marks, no status dots or glowing pips, no always-visible reaction pills under replies, and no grey-and-orange choice chips.

## Building UI

Keep product behavior in Rinkie. Generic controls take typed values and callbacks. Use tokens for color, type, spacing, radii, and motion. Prefer familiar HTML for headings, lists, tables, links, and forms.

`npm run lint` runs ESLint and the Ghoul CSS checker. After changing a ban in `scripts/fields.ts`, run `node scripts/test-ghoul-bans.ts`. Check light and dark themes, narrow widths, long content, focus, and reduced motion on the surfaces you touch.
