import type { Client } from "./client.ts";

export type BoxAppearance = {
  settings: string;
  snippets: Record<string, string>;
};

export function parseBoxSettings(text: string) {
  const fields = new Map<string, string>();
  for (const line of text.split(/\r?\n/)) {
    const match = line.match(/^([a-z-]+)[\t= ](.*)$/);
    if (match) fields.set(match[1], match[2].trim());
  }
  const size = Number(fields.get("size") ?? fields.get("font-size"));
  const width = Number(fields.get("line-width"));
  const mode = fields.get("mode");
  return {
    editorSize: size >= 10 && size <= 64 ? size : undefined,
    width: width >= 320 && width <= 3200 ? width : undefined,
    snippets: !/^(off|false|0|no)$/i.test(fields.get("snippets") ?? ""),
    mode:
      mode && ["genesis", "exodus", "samuel"].includes(mode) ? mode : undefined,
  };
}

export function noteClasses(value: unknown) {
  return (Array.isArray(value) ? value : [value])
    .flatMap((name) => (typeof name === "string" ? name.split(/[,\s]+/) : []))
    .filter(
      (name) =>
        /^[a-z][a-z0-9_-]*$/i.test(name) && !/^(sb-|yc-|cm-|yh-)/.test(name),
    )
    .join(" ");
}

// Only copy typographic properties to a fresh sheet, scoped to note content.
// Parsing into an unadopted constructable sheet drops @import. Do not insert
// the raw file into the page, serve fonts, or accept URL-bearing properties.
const presentation =
  /^(?:font(?:-family|-size|-style|-weight|-feature-settings)?|color|background-color|direction|unicode-bidi|text-align|text-transform|text-indent|text-decoration|white-space|line-height|letter-spacing|word-spacing|display|width|max-width|height|padding(?:-left|-right|-top|-bottom)?|border(?:-color|-width|-style|-radius)?|--(?:red|blue|yellow|green|white|grey|background|font-interface|font-text|font-monospace|jw-codeblock-pad-[xy]))$/;

export function scopedSnippets(
  snippets: Record<string, string>,
  scope = ":is(.yc-document, #sb-editor, #sb-editor *)",
) {
  const safe = new CSSStyleSheet();
  const source = new CSSStyleSheet();
  for (const text of Object.values(snippets)) {
    if (typeof text !== "string") continue;
    source.replaceSync(text);
    for (const rule of Array.from(source.cssRules)) {
      if (!(rule instanceof CSSStyleRule)) continue;
      const selector = rule.selectorText.replaceAll(":root", ".yc-document");
      if (/[{}]/.test(selector)) continue;
      const scoped = scope + ":is(" + selector + ")";
      let index: number;
      try {
        index = safe.insertRule(scoped + " {}", safe.cssRules.length);
      } catch {
        // A valid source selector may not be usable inside :is().
        continue;
      }
      const target = safe.cssRules[index] as CSSStyleRule;
      for (let i = 0; i < rule.style.length; i++) {
        const name = rule.style.item(i);
        if (!presentation.test(name)) continue;
        const value = rule.style.getPropertyValue(name);
        if (/url\s*\(|image-set\s*\(|\\|[{};]/i.test(value)) continue;
        target.style.setProperty(
          name,
          value,
          rule.style.getPropertyPriority(name),
        );
      }
    }
  }
  return safe;
}

/** Reuse the box-scoped datastore so offline launches retain the style and
 * shared sessions stay ephemeral. No config request gates opening a note. */
export function watchBoxAppearance(client: Client) {
  const root = document.documentElement;
  const key = ["client", "box-appearance"];
  const controller = new AbortController();
  let sheet: CSSStyleSheet | undefined;
  const dropSheet = () => {
    if (sheet)
      document.adoptedStyleSheets = document.adoptedStyleSheets.filter(
        (s) => s !== sheet,
      );
    sheet = undefined;
  };
  const apply = (appearance: BoxAppearance) => {
    if (controller.signal.aborted) return;
    const { mode, width, snippets, editorSize } = parseBoxSettings(
      appearance.settings,
    );
    root.dataset.yhMode =
      mode ?? (client.bootConfig.accountManaged ? "exodus" : "genesis");
    root.dataset.yhSnippets = String(snippets);
    if (width) root.style.setProperty("--editor-width", width + "px");
    else root.style.removeProperty("--editor-width");
    client.setBoxEditorSize(editorSize);
    dropSheet();
    if (
      snippets &&
      Object.keys(appearance.snippets).length &&
      "adoptedStyleSheets" in document
    ) {
      const styles = scopedSnippets(appearance.snippets);
      document.adoptedStyleSheets = [...document.adoptedStyleSheets, styles];
      sheet = styles;
    }
  };
  const load = async () => {
    const cached = await client.ds.get<BoxAppearance>(key).catch(() => null);
    if (cached) apply(cached);
    const response = await fetch(new URL(".yhwh", document.baseURI), {
      credentials: "same-origin",
      redirect: "error",
      cache: "no-store",
      signal: controller.signal,
    });
    if (
      !response.ok ||
      !response.headers.get("Content-Type")?.includes("application/json")
    )
      return;
    const appearance = await response.json();
    if (
      typeof appearance?.settings !== "string" ||
      !appearance.snippets ||
      typeof appearance.snippets !== "object" ||
      controller.signal.aborted
    )
      return;
    if (cached && JSON.stringify(cached) === JSON.stringify(appearance)) return;
    apply(appearance);
    await client.ds.set(key, appearance);
  };
  if (!client.bootConfig.disableSpaceStyle) {
    void load().catch(() => {}); // Offline or an earlier server.
  } else {
    root.dataset.yhSnippets = "false";
  }
  return () => {
    controller.abort();
    dropSheet();
  };
}
