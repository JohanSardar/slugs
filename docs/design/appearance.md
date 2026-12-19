# Rinkie appearance study

**Rules this adds** — The owner asked for a consistent, customizable interface with compact rounded rectangles with slightly more vertical padding than Linear, many recognizable icons, colorful data, VS Code color themes, custom backgrounds and independent controls for artwork opacity and blur. The owner later dropped automatic image-based recoloring. Specific colors, the flower mark and the type sizes in this [interactive study](appearance.html) are provisional.

## Current app

Apricot is the starting point. A VS Code import supplies the conversation colors from `editor`, navigation from `sideBar`, the selected row from `list.activeSelection`, the composer from `input`, and primary actions from `button`. Links and focus use their own tokens. Missing roles use fallbacks. Importing a theme keeps artwork in place. Picking an image keeps the theme in place.

The backdrop is one image across the window. A see-through pane reveals that image. A plain pane hides it. A separate file or built-in artwork can be assigned to the sidebar, conversation, detail panel, composer or cards. Blur and opacity belong to the selected layer. Reset artwork to clear a previously saved mixed layout. No pixel sampling or generated palettes are involved.

The earlier HTML study below documents the initial experiments. Its automatic color adjustments do not apply to imported colors in the app.


## Reference observations

First-run Mac checks used fresh profiles. No account data or signed-in sessions were used.

| Reference | Evidence | Direction for Rinkie |
| --- | --- | --- |
| Capy 0.9.2 | Grain at the edge of the sign-in screen. Packaged styles distinguish panel, button and composer treatments. | Keep texture at the edges. Reserve generous rounding for interactive elements. |
| Synara 2.1.0 | Onboarding puts multicolor agent marks in neutral tiles above a textured scene. Its styles distinguish multiline messages and stacked composer layers. | Give logos consistent optical weight and neutral backing. Let long text wrap without forcing a capsule. |
| T3 Code Nightly | The setup list aligns several provider marks and actions. The workspace keeps a narrow rail. Composer styles distinguish surface, border and highlight. | Use predictable rows and a separate set of composer colors. |
| [Craft](https://craft-support.mintlify.app/en/write-and-edit/styling/quick-guide) | Sign-in uses a cloud scene and a solid reading area. Its style guide shows document and backdrop customization. | Preview the whole composition while changing individual layers. |
| [Notion](https://www.notion.com/help/customize-and-style-your-content) | Sparse desktop sign-in. Documentation shows page icons, covers and local text highlights. | Let the user personalize individual Rinks while preserving reading order. |
| [Linear](https://linear.app/docs/display-options) | Pill sign-in actions. The published display menu groups dense aligned rows with small local switches. | Keep secondary settings compact. Use space and alignment to group related controls. |
| [Dayflow](https://dayflow.so/) | Warm first-run gradient and the owner’s weekly view reference with categorical color, app marks and translucent charts. | Separate backdrop, chart series, app identity and action colors. Keep names and values beside the chart. |

## What the study exercises

The same sample report runs under each palette. The theme supplies surface, text and action seeds. The study adjusts foregrounds toward black or white using [WCAG contrast](https://www.w3.org/WAI/WCAG22/Understanding/contrast-minimum.html). It targets 4.5 to 1 for small text and 3 to 1 for chart lines. A pale accent can remain pale in the picker while its visible control uses a darker shade. Labels carry category meaning even when hues are hard to distinguish.

For images, use the overall tone to choose light or dark chrome. Even an average gray wallpaper can contain extreme local values. Place a protective overlay over the image and give the reading surface its own opaque color. Keep the original wallpaper local to the preview. Settings reset on reload.

The [VS Code color theme format](https://code.visualstudio.com/api/extension-guides/color-theme) is a source of colors. This study reads local JSON or JSONC and common VSIX packages with contributed JSON themes, including relative theme includes inside the package. It maps hex editor background, foreground and button or focus colors. It ignores alpha, syntax highlighting, extension code and unrelated settings. Standalone files need their own background. Test with trusted files only. Production import needs hardened archive handling, validation of resource use and broader theme coverage.

## Framework boundary

This standalone HTML study uses Ghoul token names without changing the shared package. Move the palette resolver into Ghoul after reviewing the same combinations on actual conversation and activity surfaces. Keep app identities, permission states and brand assets in Rinkie. Verify focus, hover, selected, disabled, error and pending states before adopting a shared theme. Contrast alone cannot guarantee pleasing combinations.
