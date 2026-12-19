import { lineEnd, lineStart } from "@silverbulletmd/silverbullet/lib/lines";

const listItemPrefix = /^(\s*(?:[*+-]|\d+[.)])\s+)/;
const taskPrefix = /^\s*(?:[*+-]|\d+[.)])\s+\[[^\]]*\]\s/;

// A selection ending just before the next line's first character excludes it.
function selectionLineEnd(text: string, from: number, to: number) {
  return lineEnd(text, to > from && text[to - 1] === "\n" ? to - 1 : to);
}

export type LineResult = {
  from: number;
  to: number;
  insert: string;
  cursor: number;
};

/**
 * Rewrites the lines touched by `[from, to]`. `rewrite(line)` returns null to
 * keep a line, or an edit inside it: `remove` characters at offset `at` are
 * replaced by `insert`. Blank lines inside a multi-line range are kept. A
 * cursor after an edit shifts with it, one inside the removed span goes to the
 * end of the inserted text. Returns null when nothing changes, otherwise the
 * replacement for the line range and the new cursor position.
 */
function mapTouchedLines(
  text: string,
  from: number,
  to: number,
  cursor: number,
  rewrite: (
    line: string,
  ) => { at: number; remove: number; insert: string } | null,
): LineResult | null {
  const start = lineStart(text, from);
  const end = selectionLineEnd(text, from, to);
  const original = text.slice(start, end).split("\n");
  let changed = false;
  let offset = start;
  let newCursor = cursor;
  const lines = original.map((line) => {
    const lineFrom = offset;
    offset += line.length + 1;
    if (line.trim() === "" && original.length > 1) return line;
    const edit = rewrite(line);
    if (!edit) return line;
    changed = true;
    const editFrom = lineFrom + edit.at;
    if (cursor >= editFrom + edit.remove) {
      newCursor += edit.insert.length - edit.remove;
    } else if (cursor > editFrom) {
      newCursor += editFrom + edit.insert.length - cursor;
    }
    return (
      line.slice(0, edit.at) + edit.insert + line.slice(edit.at + edit.remove)
    );
  });
  if (!changed) return null;
  return { from: start, to: end, insert: lines.join("\n"), cursor: newCursor };
}

/**
 * Turns every line touched by `[from, to]` into a task: a plain line becomes
 * `* [ ] line`, a list item gets `[ ] ` after its bullet, a task stays as is.
 * Blank lines inside a multi-line range are left alone.
 * Returns null when nothing changes, otherwise the replacement for the line
 * range and where a cursor at `cursor` ends up.
 */
export function taskifyLines(
  text: string,
  from: number,
  to: number,
  cursor: number,
): LineResult | null {
  return mapTouchedLines(text, from, to, cursor, (line) => {
    if (taskPrefix.test(line)) return null;
    const bullet = line.match(listItemPrefix)?.[1];
    if (bullet !== undefined) {
      return { at: bullet.length, remove: 0, insert: "[ ] " };
    }
    return { at: line.match(/^\s*/)![0].length, remove: 0, insert: "* [ ] " };
  });
}

/** Toggle one kind of list, replacing the other kind's marker in place.
 * Keep the indentation, quote depth and task state. Each nested level has
 * its own count, so a parent continues where it left off. */
export function listifyLines(
  text: string,
  from: number,
  to: number,
  ordered = false,
): { from: number; to: number; insert: string; cursor?: number } {
  const start = lineStart(text, from);
  const end = selectionLineEnd(text, from, to);
  const prefix = /^(\s*(?:>\s*)*)((?:[*+-]|\d+[.)])\s+)?/;
  const lines = text.slice(start, end).split("\n");
  const removeMarkers = lines.every((line) => {
    if (lines.length > 1 && !line.trim()) return true;
    const marker = prefix.exec(line)![2];
    return !!marker && /^\d/.test(marker) === ordered;
  });
  const counts = new Map<number, number>();
  const result = mapTouchedLines(text, from, to, from, (line) => {
    const [, indent, marker = ""] = line.match(prefix)!;
    const at = indent.length;
    let insert = "";
    if (!removeMarkers) {
      if (ordered) {
        for (const depth of counts.keys()) {
          if (depth > at) counts.delete(depth);
        }
        const next = (counts.get(at) ?? 0) + 1;
        counts.set(at, next);
        insert = `${next}. `;
      } else insert = "* ";
    }
    return { at, remove: marker.length, insert };
  });
  // All-blank multi-line selections don't need an edit.
  return result
    ? { ...result, cursor: from === to ? result.cursor : undefined }
    : { from: start, to: end, insert: text.slice(start, end) };
}

export function quoteLines(text: string, from: number, to: number) {
  const start = lineStart(text, from);
  const end = selectionLineEnd(text, from, to);
  const removeMarkers = text
    .slice(start, end)
    .split("\n")
    .every((line) => !line.trim() || /^\s*>/.test(line));
  return mapTouchedLines(text, from, to, from, (line) => {
    const [, indent, marker] = /^(\s*)(> ?)?/.exec(line)!;
    return {
      at: indent.length,
      remove: removeMarkers && marker ? marker.length : 0,
      insert: removeMarkers && marker ? "" : "> ",
    };
  });
}

// Indentation and quote markers, then an ATX heading marker (a `#tag` is text)
const headingPrefix = /^(\s{0,3}(?:>\s?)*)(#{1,6}(?:\s+|$))?/;

/**
 * Sets every line touched by `[from, to]` to heading `level` (1–6), or to
 * normal text (`level` 0) by removing its `#` marker. List items and tasks are
 * left alone, as are blank lines inside a multi-line range; a quote keeps its
 * `>`. Returns null when nothing changes, otherwise the replacement for the
 * line range and where a cursor at `cursor` ends up.
 */
export function headingLines(
  text: string,
  from: number,
  to: number,
  cursor: number,
  level: number,
): LineResult | null {
  const marker = level > 0 ? `${"#".repeat(level)} ` : "";
  return mapTouchedLines(text, from, to, cursor, (line) => {
    if (listItemPrefix.test(line)) return null;
    const [, prefix, old = ""] = line.match(headingPrefix)!;
    if (old === marker) return null;
    return { at: prefix.length, remove: old.length, insert: marker };
  });
}
