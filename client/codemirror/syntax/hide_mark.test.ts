import { markdown } from "@codemirror/lang-markdown";
import { ensureSyntaxTree } from "@codemirror/language";
import { EditorState } from "@codemirror/state";
import { expect, test } from "vitest";
import { hideMarksPlugin } from "./hide_mark.ts";

function hidden(doc: string, anchor: number, readOnly = false) {
  const marks = hideMarksPlugin();
  let state = EditorState.create({
    doc,
    selection: { anchor },
    extensions: [markdown(), marks, EditorState.readOnly.of(readOnly)],
  });
  ensureSyntaxTree(state, doc.length, 1000);
  state = state.update({ selection: { anchor } }).state;
  const ranges: string[] = [];
  state.field(marks).between(0, doc.length, (from, to) => {
    ranges.push(doc.slice(from, to));
  });
  return ranges;
}

test("live preview reveals only the active emphasis, even beside inline code", () => {
  expect(hidden("Hi **name**`code`", 0)).toEqual(["**", "**", "`", "`"]);
  expect(hidden("Hi **name**`code`", 7)).toEqual(["`", "`"]);
  expect(hidden("Hi **name**`code`", 14)).toEqual(["**", "**"]);
});

test("nested formatting stays rendered outside the active span", () => {
  expect(hidden("**one _two_ three**", 3)).toEqual(["_", "_"]);
  expect(hidden("**one _two_ three**", 8)).toEqual([]);
  expect(hidden("**one _two_ three**", 8, true)).toEqual([
    "**",
    "_",
    "_",
    "**",
  ]);
});
