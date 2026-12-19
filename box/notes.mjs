import { safe } from "./sync.mjs";

// Follow and find backlinks with the same lookup rules. Prefer the current
// folder, then a path in the box, then an unambiguous basename.
export function lookup(paths) {
  const files = new Set(paths);
  const names = new Map();
  for (const path of files) {
    const leaf = path.split("/").pop();
    for (const name of new Set([leaf, leaf.replace(/\.md$/i, "")]))
      names.set(name, names.has(name) ? null : path);
  }
  return (source, link) => {
    const raw = link.trim().split("#")[0];
    if (!raw || /^(?:[\w+.-]+:|\/\/)/.test(raw)) return;
    let name = raw;
    try {
      name = decodeURIComponent(raw);
    } catch {
      /* A literal percent. */
    }
    const parts = name.startsWith("/") ? [] : source.split("/").slice(0, -1);
    for (const part of name.split("/")) {
      if (part === "..") parts.pop();
      else if (part && part !== ".") parts.push(part);
    }
    for (const path of [parts.join("/"), name]) {
      if (files.has(path)) return path;
      if (files.has(path + ".md")) return path + ".md";
    }
    if (names.get(name) === null) throw Error("Use a full path for " + name);
    return names.get(name);
  };
}

export function backlink(text, source, target, resolve) {
  const links =
    /\[\[([^\]|\n]+)(?:\|[^\]\n]*)?\]\]|\[[^\]\n]*\]\((?:<([^>\n]+)>|([^\s)]+))(?:\s+"[^"]*")?\)/g;
  for (const match of text.matchAll(links)) {
    try {
      if (resolve(source, match[1] || match[2] || match[3]) === target)
        return match.index;
    } catch {
      /* A bare name with two possible destinations is ambiguous. */
    }
  }
  return -1;
}

export function canPublish({ path, size }) {
  return (
    safe(path) &&
    !/(?:^|\/)_(?:.*\/|[^/]*$)|(?:^|\/)(?:private|drafts?)(?:\/|\.|$)|\(cloud conflict /i.test(
      path,
    ) &&
    /\.md$/i.test(path) &&
    size <= 3 * 1024 * 1024
  );
}

// Export a snapshot, never a live link to a private note. Only the user
// selects files. Refuse incomplete metadata and explicit privacy markers.
export function publicCopy(file, text) {
  if (!canPublish(file)) throw Error("Choose a public Markdown note.");
  text = text.replace(/^\uFEFF/, "");
  if (/^---[ \t]*\r?\n/.test(text)) {
    const header = text.match(
      /^---[ \t]*\r?\n([\s\S]*?)^---[ \t]*(?:\r?\n|$)/m,
    );
    if (
      !header ||
      /(?:^|[,{\n])\s*["']?(?:(?:draft|private)["']?\s*:\s*["']?(?:true|yes|on|1)|publish["']?\s*:\s*["']?(?:false|no|off|0)|(?:visibility|status)["']?\s*:\s*["']?(?:private|draft))\b/i.test(
        header[1],
      )
    )
      throw Error(file.path + " · Check private or incomplete frontmatter");
    text = text.slice(header[0].length);
  }
  if (!text.trim() || text.includes("\0"))
    throw Error(file.path + " · No text to publish");
  return text;
}
