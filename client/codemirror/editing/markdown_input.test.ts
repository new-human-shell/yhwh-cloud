import { markdown } from "@codemirror/lang-markdown";
import { EditorState } from "@codemirror/state";
import { expect, test } from "vitest";
import {
  advanceLinkField,
  pasteLink,
  wrapTypedMarker,
} from "./markdown_input.ts";

function page(doc: string, anchor: number, head = anchor, readOnly = false) {
  return EditorState.create({
    doc,
    selection: { anchor, head },
    extensions: [markdown(), EditorState.readOnly.of(readOnly)],
  });
}

test("typing markers around a backward selection keeps its direction", () => {
  let state = page("some words", 10, 5);
  for (const mark of "**") {
    state = state.update(wrapTypedMarker(state, mark)!).state;
  }
  expect(state.doc.toString()).toBe("some **words**");
  expect(state.selection.main.anchor).toBe(12);
  expect(state.selection.main.head).toBe(7);
});

test("typing in code, across lines, or at the caret stays literal", () => {
  expect(wrapTypedMarker(page("```\ncode\n```", 4, 8), "*")).toBeUndefined();
  expect(wrapTypedMarker(page("one\ntwo", 0, 7), "_")).toBeUndefined();
  expect(wrapTypedMarker(page("one", 0), "*")).toBeUndefined();
  expect(wrapTypedMarker(page("one", 0, 3, true), "*")).toBeUndefined();
});

function tab(doc: string, head: number) {
  let state = page(doc, head);
  return advanceLinkField({ state, dispatch: (tr) => (state = tr.state) })
    ? [state.selection.main.from, state.selection.main.to]
    : null;
}

test("Tab advances through empty, populated and nested Markdown links", () => {
  expect(tab("[]()", 1)).toEqual([3, 3]);
  expect(tab("[title](url)", 6)).toEqual([8, 11]);
  expect(tab("[title](url)", 11)).toEqual([12, 12]);
  expect(tab("[title](url)", 4)).toBeNull();
  expect(tab("[]()", 3)).toEqual([4, 4]);
  expect(tab("text", 2)).toBeNull();
  expect(tab("- [page]()", 7)).toEqual([9, 9]);
});

test("pasting a URL over a label inserts one Markdown link with the caret after it", () => {
  const state = page("a label.", 2, 7);
  const edit = pasteLink(state, "https://example.com");
  expect(edit).toBeDefined();
  const result = state.update(edit!).state;
  expect(result.doc.toString()).toBe("a [label](https://example.com).");
  expect(result.selection.main.head).toBe(result.doc.length - 1);
  expect(pasteLink(state, "https://example.com/(A)")?.changes.insert).toBe(
    "[label](<https://example.com/(A)>)",
  );
});

test("plain text, existing links, multiline text and code keep literal paste", () => {
  const url = "https://example.org";
  expect(pasteLink(page("a", 0, 1), `${url} plus words`)).toBeUndefined();
  expect(pasteLink(page("[link](site)", 7, 11), url)).toBeUndefined();
  expect(pasteLink(page("one\ntwo", 0, 7), url)).toBeUndefined();
  expect(pasteLink(page("    code", 4, 8), url)).toBeUndefined();
});
