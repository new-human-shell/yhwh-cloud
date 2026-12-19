# Writing in a box

On the phone, tap **cd** to jump to a file. Swipe from the left edge for folders or from the right for headings and backlinks. On the laptop, use the two panel buttons.

Type `[[` to search note names while you write. Give a link a different label with `[[First steps|Start here]]`. When two notes share a name, include the folder. The chain icon in the outline lists notes that link here.

## Shortcuts

| Action | Laptop |
| --- | --- |
| New note | Ctrl+N |
| Jump to a file | Ctrl+O |
| Search inside notes | Ctrl+Shift+F |
| Commands | Ctrl+P |
| Read or edit | Ctrl+E |
| Settings | Ctrl+, |

Use Command on a Mac. Tap the checkbox in live preview to complete a task. In source mode the same line reads `- [x] Done`.

## Change the page

Open **Settings → Appearance**. Move the size slider and switch off any snippets you would like to change. For a style of your own, make a CSS file under `.yhwh/snippets/` and tap **Reload**. For example, save this as `titles.css` to make the top heading green.

```css
h1, .cm-header-1 {
  color: #a7c080 !important;
}
```

Existing styles in `.obsidian/snippets/` are also read. The local editor imports typography and layout rules for note content. Hidden folders stay on your device. Open **Box settings** to edit the lines in `.yhwh/settings` directly.

[[index|YHWH Cloud]] · [[Sync]]
