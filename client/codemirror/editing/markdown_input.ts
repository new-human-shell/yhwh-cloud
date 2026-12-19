import { syntaxTree } from "@codemirror/language";
import {
  EditorSelection,
  type EditorState,
  type StateCommand,
} from "@codemirror/state";
import { EditorView } from "@codemirror/view";

// A link's destination, code, and frontmatter need literal input. Resolve
// both host and nested language nodes so e.g. a JavaScript fence counts.
function expectsLiteralInput(state: EditorState, from: number, link = false) {
  for (
    let node = syntaxTree(state).resolveInner(from, 1);
    node.parent;
    node = node.parent
  ) {
    if (
      [
        "FrontMatter",
        "FencedCode",
        "InlineCode",
        "CodeBlock",
        "URL",
        "LuaDirective",
      ].includes(node.name)
    )
      return true;
    if (
      link &&
      ["Link", "Image", "WikiLink", "NakedURL", "Autolink"].includes(node.name)
    )
      return true;
  }
  return false;
}

/** Pasting a URL on a label creates one link in one undo step. Ordinary
 * text, code, links being edited and multiline pastes use native paste. */
export function pasteLink(state: EditorState, text: string) {
  const { from, to, empty } = state.selection.main;
  if (
    state.readOnly ||
    empty ||
    state.selection.ranges.length > 1 ||
    state.doc.lineAt(from).to < to ||
    !/^https?:\/\/\S+$/i.test(text) ||
    !URL.canParse(text) ||
    expectsLiteralInput(state, from, true)
  )
    return;
  const label = state.sliceDoc(from, to);
  if (!label.trim() || /[[\]]/.test(label)) return;
  const url = /[()]/.test(text) ? `<${text}>` : text;
  const insert = `[${label}](${url})`;
  return {
    changes: { from, to, insert },
    selection: { anchor: from + insert.length },
    scrollIntoView: true,
    userEvent: "input.paste",
  };
}

/** Selection is intentional. Typing a marker surrounds it and leaves it
 * selected, so typing * twice bolds it, and typing == highlights it. */
export function wrapTypedMarker(state: EditorState, marker: string) {
  if (state.readOnly || !/^[*_~=\x60]$/.test(marker)) return;
  for (const { from, to, empty } of state.selection.ranges) {
    if (
      empty ||
      state.doc.lineAt(from).to < to ||
      expectsLiteralInput(state, from)
    )
      return;
  }
  return state.changeByRange(({ from, to, anchor, head }) => ({
    changes: [
      { from, insert: marker },
      { from: to, insert: marker },
    ],
    range: EditorSelection.range(anchor + 1, head + 1),
  }));
}

export const surroundSelection = EditorView.inputHandler.of(
  (view, from, to, text) => {
    const main = view.state.selection.main;
    if (view.composing || from === to || from !== main.from || to !== main.to)
      return false;
    const edit = wrapTypedMarker(view.state, text);
    if (!edit) return false;
    view.dispatch({ ...edit, userEvent: "input.type", scrollIntoView: true });
    return true;
  },
);

/** Tab through a Markdown link's label and URL. Only intercept the key
 * at the end of a field, leaving ordinary Tab indentation untouched. */
export const advanceLinkField: StateCommand = ({ state, dispatch }) => {
  const { head, empty } = state.selection.main;
  if (state.readOnly || !empty || state.selection.ranges.length !== 1)
    return false;
  let node = syntaxTree(state).resolveInner(head);
  while (node.name !== "Link" && node.name !== "Image") {
    if (!node.parent) return false;
    node = node.parent;
  }
  const marks = node.getChildren("LinkMark");
  if (marks.length !== 4 || state.sliceDoc(marks[2].from, marks[2].to) !== "(")
    return false;
  if (head === marks[1].from) {
    dispatch(
      state.update({
        selection: {
          anchor: marks[2].to,
          head: node.getChild("URL")?.to ?? marks[2].to,
        },
        scrollIntoView: true,
      }),
    );
    return true;
  }
  if (head !== marks[3].from) return false;
  dispatch(
    state.update({ selection: { anchor: node.to }, scrollIntoView: true }),
  );
  return true;
};
