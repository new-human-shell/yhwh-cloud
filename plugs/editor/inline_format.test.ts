import { expect, test } from "vitest";
import { formatInline } from "./inline_format.ts";

test("formatting around whitespace toggles cleanly with or without delimiters selected", () => {
  expect(formatInline("a word ", 1, 7, "**")).toEqual({
    changes: { from: 2, to: 6, insert: "**word**" },
    selection: { anchor: 4, head: 8 },
  });
  for (const [from, to] of [
    [2, 10],
    [4, 8],
  ]) {
    expect(formatInline("a **word** ", from, to, "**")).toEqual({
      changes: { from: 2, to: 10, insert: "word" },
      selection: { anchor: 2, head: 6 },
    });
  }
});

test("partial marker selection never deletes unselected text", () => {
  expect(formatInline("**word next", 2, 6, "**")?.changes).toEqual({
    from: 2,
    to: 6,
    insert: "**word**",
  });
  expect(formatInline("**word next", 0, 6, "**")?.changes).toEqual({
    from: 0,
    to: 6,
    insert: "****word**",
  });
});

test("toggling in place enters, exits and cancels inline formatting", () => {
  expect(formatInline("", 0, 0, "**")).toEqual({
    changes: { from: 0, to: 0, insert: "****" },
    selection: { anchor: 2 },
  });
  expect(formatInline("****", 2, 2, "**")).toEqual({
    changes: { from: 0, to: 4, insert: "" },
    selection: { anchor: 0 },
  });
  expect(formatInline("**word**", 6, 6, "**")).toEqual({
    selection: { anchor: 8 },
  });
});

test("inside a word formatting preserves the cursor and handles Unicode", () => {
  expect(formatInline("on 明月", 4, 4, "**")).toEqual({
    changes: { from: 3, to: 5, insert: "**明月**" },
    selection: { anchor: 6 },
  });
  expect(formatInline("on **明月**", 6, 6, "**")).toEqual({
    changes: { from: 3, to: 9, insert: "明月" },
    selection: { anchor: 4 },
  });
});
