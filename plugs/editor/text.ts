import { editor } from "@silverbulletmd/silverbullet/syscalls";
import { formatInline } from "./inline_format.ts";
import {
  headingLines,
  listifyLines,
  quoteLines,
  taskifyLines,
} from "./line_prefix.ts";

async function formatLines(
  transform: (
    text: string,
    from: number,
    to: number,
    cursor: number,
  ) => {
    from: number;
    to: number;
    insert: string;
    cursor?: number;
  } | null,
) {
  const [selection, text, cursor] = await Promise.all([
    editor.getSelection(),
    editor.getText(),
    editor.getCursor(),
  ]);
  const result = transform(text, selection.from, selection.to, cursor);
  if (!result) return;
  const { from, to, insert } = result;
  await editor.dispatch({
    changes: { from, to, insert },
    selection:
      selection.from === selection.to
        ? { anchor: result.cursor }
        : { anchor: from, head: from + insert.length },
    scrollIntoView: true,
  });
}

export function quoteSelection() {
  return formatLines(quoteLines);
}

export function listifySelection() {
  return formatLines((text, from, to) => listifyLines(text, from, to));
}

export function numberListifySelection() {
  return formatLines((text, from, to) => listifyLines(text, from, to, true));
}

export function taskifyLine() {
  return formatLines(taskifyLines);
}

export function setHeading(cmdDef: { level: number }) {
  return formatLines((text, from, to, cursor) =>
    headingLines(text, from, to, cursor, cmdDef.level),
  );
}

export async function wikiLinkSelection() {
  const { from, to, text } = await editor.getSelection();
  await editor.dispatch({
    changes: { from, to, insert: `[[${text}]]` },
    selection: { anchor: to + (from === to ? 2 : 4) },
    scrollIntoView: true,
  });
  if (from === to) await editor.startCompletion();
}

export async function linkSelection() {
  const { from, to, text } = await editor.getSelection();
  const isUrl = !!text && URL.canParse(text);
  const insert = isUrl ? `[](${text})` : `[${text}]()`;
  await editor.dispatch({
    changes: { from, to, insert },
    selection: { anchor: from + (text && !isUrl ? insert.length - 1 : 1) },
    scrollIntoView: true,
  });
}

export async function wrapSelection(cmdDef: { wrapper: string }) {
  const [text, { from, to }] = await Promise.all([
    editor.getText(),
    editor.getSelection(),
  ]);
  const edit = formatInline(text, from, to, cmdDef.wrapper);
  if (edit) await editor.dispatch({ ...edit, scrollIntoView: true });
}
