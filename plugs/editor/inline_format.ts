/** CodeMirror's changes and new selection belong to one undoable edit. */
export function formatInline(
  text: string,
  from: number,
  to: number,
  marker: string,
) {
  const size = marker.length;
  const selected = text.slice(from, to);
  if (!selected) {
    // Inside a word, keep the caret on the same letter and toggle the
    // whole word. At a boundary, open a fresh pair ready for typing.
    const word = /[\p{Letter}\p{Mark}\p{Number}]/u;
    let start = from;
    let end = to;
    while (start > 0 && word.test(text[start - 1])) start--;
    while (end < text.length && word.test(text[end])) end++;
    if (start < from && end > to) {
      const wrapped =
        start >= size &&
        text.startsWith(marker, start - size) &&
        text.startsWith(marker, end);
      const value = text.slice(start, end);
      return wrapped
        ? {
            changes: { from: start - size, to: end + size, insert: value },
            selection: { anchor: from - size },
          }
        : {
            changes: { from: start, to: end, insert: marker + value + marker },
            selection: { anchor: from + size },
          };
    }
    // A second press after typing ends the formatting. An empty pair
    // created accidentally can be removed by pressing the shortcut again.
    if (text.startsWith(marker, from)) {
      if (from >= size && text.startsWith(marker, from - size)) {
        return {
          changes: { from: from - size, to: to + size, insert: "" },
          selection: { anchor: from - size },
        };
      }
      return { selection: { anchor: from + size } };
    }
    return {
      changes: { from, to, insert: marker + marker },
      selection: { anchor: from + size },
    };
  }

  // Double-click often selects a trailing space. Whitespace outside the
  // delimiters is required for Markdown emphasis to render.
  const value = selected.trim();
  if (!value) return;
  from += selected.length - selected.trimStart().length;
  to = from + value.length;
  if (
    value.length >= 2 * size &&
    value.startsWith(marker) &&
    value.endsWith(marker)
  ) {
    const insert = value.slice(size, -size);
    return {
      changes: { from, to, insert },
      selection: { anchor: from, head: from + insert.length },
    };
  }
  if (
    from >= size &&
    text.startsWith(marker, from - size) &&
    text.startsWith(marker, to)
  ) {
    return {
      changes: { from: from - size, to: to + size, insert: value },
      selection: { anchor: from - size, head: to - size },
    };
  }
  return {
    changes: { from, to, insert: marker + value + marker },
    selection: { anchor: from + size, head: to + size },
  };
}
