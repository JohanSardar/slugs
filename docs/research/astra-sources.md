# Rinkie build assignments and Ghoul design references

**Rules this adds**

- None. These are research findings and proposed trials. The [product plan](../plan.md) and [frontend guide](../frontend.md) record the owner's decisions.

Checked 13 December 2026. No Rinkie build was run with the candidate models for this study.

## Which work to try first

Start with **GPT-6.3 Astra at medium** for a bounded change you can review while working, such as a message menu that returns focus correctly. Try **Persistent mode** when the same task requires repeated diagnosis and verification, such as reproducing a duplicate result after a worker restart. OpenAI's [model reference](https://developers.openai.com/api/docs/models/gpt-6.3-astra) and [Persistent reasoning guide](https://developers.openai.com/api/docs/guides/persistent-reasoning) describe one model with mutually exclusive settings. The [Codex guide](https://developers.openai.com/codex/whats-new/gpt-63-astra) warns that Persistent can use substantially more tokens. Persistent describes work on a single request. It says nothing about Rinkie retaining memory.

Try [Claude Opus 5.5](https://www.anthropic.com/claude-opus-5-5) on a change spanning Ghoul's public control contract and a Rinkie caller. Anthropic describes multi-file work drawn from Cursor sessions. Try [Gemini 4 Neon](https://deepmind.google/models/model-cards/gemini-4-neon/) on a reproducible interaction bug, supplying the recording and repository together. Google lists iterative repository debugging and multimodal work among intended uses. These are plausible assignments to test. Neither source establishes a specialty relative to the other candidates.

### Independent comparison

Artificial Analysis publishes expandable tables for [Astra and Opus](https://artificialanalysis.ai/models/comparisons/gpt-6-3-astra-vs-claude-opus-5-5) and [Astra and Neon](https://artificialanalysis.ai/models/comparisons/gpt-6-3-astra-vs-gemini-4-neon). Expand all effort levels and read the named rows under each configuration. Both tables agreed on the Astra columns when checked. The table includes medium and the highest fixed setting displayed for each alternative to make the effect of that choice visible.

| Configuration | Terminal-Bench 4.1 | FrontierCode-AA 2.0 |
| --- | ---: | ---: |
| GPT-6.3 Astra, medium | 60.6% | 44.8% |
| GPT-6.3 Astra, Persistent | 63.6% | 48.1% |
| Claude Opus 5.5, medium | 53.0% | 33.1% |
| Claude Opus 5.5, max | 59.1% | 46.9% |
| Gemini 4 Neon, medium | 55.1% | 36.9% |
| Gemini 4 Neon, xhigh | 65.2% | 44.4% |

Neon xhigh and Astra Persistent trade places across the two tasks. Even within Astra, [the same tables](https://artificialanalysis.ai/models/comparisons/gpt-6-3-astra-vs-gemini-4-neon) show max ahead of Persistent on both. Effort labels do not guarantee equal compute. Small gaps have uncertain significance. [OpenAI's launch table](https://openai.com/index/introducing-gpt-6-3-astra/) gives different Terminal-Bench figures, and Anthropic's launch uses version 4.0. Keep those results separate.

None of these rows measures visual taste, accessibility, time to an accepted Rinkie change or the cost of rework. For an assignment decision, give candidates the same starting commit, brief, tools and acceptance flow. Compare recordings without model labels. Check whether the draft survives steering and reconnection, whether the result appears once and whether the change respects Ghoul's boundary. Record elapsed time, billed usage and human corrections alongside the diff.

## What to inspect in a desktop client

| Evidence you can inspect | Small experiment in Rinkie |
| --- | --- |
| Emil Kowalski's original posts on [list hover](https://x.com/emilkowalski/status/1959952049627365474) and [keyboard actions](https://x.com/emilkowalski/status/2054264701790421135), plus his [interactive comparisons](https://emilkowal.ski/ui/you-dont-need-animations). Rauno Freiberg's [Invisible Details of Interaction Design](https://rauno.me/craft/interaction-design) shows the app switcher and direct manipulation. | Sweep the sidebar, then switch conversations by keyboard. Try immediate emphasis and focus. During a split resize, keep the divider under the pointer. Check that reversing direction never waits for a transition. Keep Atlas's face-to-dots motion in chat and its reduced-motion face still. |
| [JohnPhamous's nested menu demonstration](https://x.com/JohnPhamous/status/1657083267299028992) shows accidental selection while crossing rows. W3C describes [menu entry](https://www.w3.org/WAI/ARIA/apg/patterns/menu-button/) and [Escape and focus return](https://www.w3.org/WAI/ARIA/apg/patterns/menubar/). | If a submenu is needed, cross diagonally into it and check that a neighboring row does not steal selection. Open the same action by touch and keyboard. Escape back to the invoking control while Activity updates. |
| [Vercel's interface guidelines](https://vercel.com/design/guidelines) cover tabular numerals, line breaks, zoom and unobscured focus. | Compare changing elapsed times with tabular numerals. Keep prose in the chosen reading face. Enlarge the font and wrap a long mention beside punctuation. Inspect the text baseline separately from icon centering and check the sticky composer leaves focus visible. |
| [Linear's design refresh](https://linear.app/now/behind-the-latest-design-refresh) shows sidebar emphasis, quieter borders and a palette editor. [VS Code's color reference](https://code.visualstudio.com/api/references/theme-color) distinguishes active and inactive list selection from keyboard focus. | Map imported selection foreground and background together. Inspect focus separately with the sidebar active and after moving into the draft. Swap light and dark themes over bright and dark wallpaper. Check that selected rows, invitation edges, controls and grouping remain legible and stationary. |
| [T3 Code](https://t3.codes) demonstrates inline diff review before publishing. [Linear's redesign account](https://linear.app/now/how-we-redesigned-the-linear-ui) describes stress tests for environment, appearance and hierarchy. | Review an actual file revision. Can someone identify what changed and inspect it from the result? Compare a short answer with simultaneous jobs and a pending approval. Look for duplicate status labels, decorative containers and repeated action bars competing with the answer. Preserve the approval's recipient, consequence and controls. |

Start with the message menu. Ghoul can own focus, keyboard behavior and visual states. Rinkie supplies applicable actions, permissions and message identity. Review the recording against the owner's examples before extending a pattern across both apps. The proposed checks in the frontend guide remain proposals.
