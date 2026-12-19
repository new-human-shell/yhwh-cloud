---
description: The inline rendering of Markdown formatting as you type.
tags: glossary
references:
- client/markdown_renderer/markdown_render.ts
---
SilverBullet uses a “live preview” markdown editor. This mechanism is heavily inspired by [Obsidian’s live preview mode](https://obsidian.md/help/edit-and-read#Live+Preview).

The editor displays [[Reference/Markdown]] as formatted text. For example, `[SilverBullet website](https://silverbullet.md)` appears as a clickable link until you reveal its source.

# Revealing the source
On an editable page, moving the cursor inside a formatted element reveals its source. **Alt-click** (or **Option-click** on Mac) explicitly reveals source in both editable and read-only pages.

In a read-only page, ordinary keyboard navigation keeps links and widgets rendered. Alt/Option-click to reveal source, then select and copy it. The source stays visible while the selection touches its range. Moving entirely outside it hides the source again. Read-only access does not allow you to change the page.

# Toggling live preview
If you prefer to see the raw markdown at all times, run the ${widgets.commandButton("Editor: Toggle Markdown Syntax Rendering")} command. This switches between live preview mode and raw markdown mode.

# Widget rendering
[[Reference/Space Lua#Expressions]] (`${...}`) are rendered inline in place. The underlying code follows the source-reveal rules above. Queries, templates and widgets display their results within the document. An expression re-runs when something it read changes. See [[API/widget#When expressions update]]. Use a block widget's menu (the ⋮ beside it on desktop, its ⋯ on touch devices) to edit, copy, bake, move or delete it.

# Editing notes in YHWH Cloud

Use **Ctrl** on Linux and Windows or **Cmd** on macOS. The buttons above the editor run the same commands as the keyboard. Find **Configuration: Keyboard Shortcuts** in the command palette to change the bindings.

| Action | Shortcut |
| --- | --- |
| New note in the current directory | Ctrl+N or Ctrl+Alt+N if your browser opens a window |
| Switch notes | Ctrl+O |
| Toggle directory tree | Ctrl+Shift+O |
| Open the command palette | Ctrl+P or Ctrl+/ |
| Switch between live preview and Markdown source | Ctrl+Alt+E |
| Bold, italic, or inline code | Ctrl+B, Ctrl+I, or Ctrl+backtick |
| Insert a web link or a wiki link | Ctrl+K or Ctrl+Alt+K |
| Numbered list, bullet list, or task | Ctrl+Shift+7, 8, or 9 |
| Heading level 1 through 6 | Ctrl+Alt+1 through 6 |
| Return to normal text | Ctrl+Alt+0 |

Select text and type `**` to make it bold or `==` to highlight it. You can also place the caret inside a word and press **Ctrl+B** to toggle bold without moving the caret to the end of the word.

Paste a web address onto a selected label to turn it into a link. With **Ctrl+K**, use **Tab** at the end of the label to move into the address and **Tab** at the end of the address to leave the link. Type `[[` to choose another note by name.

For a code block, type three backticks, optionally add a language, then press **Enter**. The closing fence appears underneath the caret. Use **/** at the start of a line to browse insertable blocks.
