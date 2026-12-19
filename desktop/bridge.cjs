const fs = require("node:fs/promises");
const path = require("node:path");
const { randomUUID } = require("node:crypto");
const { configure } = require("./config.cjs");
const { credentials, endpoint } = require("./dav.cjs");
const { files, atomic, text, parts } = require("./files.cjs");

async function bridge({ home, documents, state, pick, open, storage, env }) {
  const config = await configure(home, env);
  const clouds = await credentials(
    config,
    storage,
    path.join(state, "keyring"),
  );
  const boxes = new Map();
  let active = (await config.read("active")).trim();
  let connect;
  for (const line of (await config.read("boxes")).split("\n").filter(Boolean)) {
    const [id, folder] = line.split("\t");
    if (!id || !path.isAbsolute(folder || ""))
      throw new Error(`Invalid box in ${config.primary}`);
    boxes.set(id, { id, name: path.basename(folder), path: folder });
  }

  async function add(folder) {
    const dir = await fs.realpath(folder);
    if (/[\x00-\x1f]/.test(dir) || dir === path.parse(dir).root || dir === home)
      throw new Error("Choose a dedicated folder for this box.");
    const name = path.basename(dir);
    for (const box of boxes.values()) {
      if (box.path === dir) return box;
      if (
        box.path.startsWith(dir + path.sep) ||
        dir.startsWith(box.path + path.sep)
      )
        throw new Error(
          `Boxes cannot overlap. Choose a folder outside ${box.name}.`,
        );
    }
    const box = { id: randomUUID(), name, path: dir };
    const settings = await files(dir).settings();
    // Existing notes and settings are never replaced when adding a folder.
    await fs.writeFile(settings, "", { flag: "wx", mode: 0o600 }).catch((e) => {
      if (e.code !== "EEXIST") throw e;
    });
    const all = [...boxes.values(), box].map(
      (row) => `${row.id}\t${row.path}\n`,
    );
    await config.write("boxes", all.join(""));
    boxes.set(box.id, box);
    return box;
  }

  async function create(name) {
    if (parts(name).length !== 1)
      throw new Error("Use a folder name without slashes.");
    const parent = path.join(documents, "YHWH Cloud");
    await fs.mkdir(parent, { recursive: true, mode: 0o700 });
    const folder = path.join(parent, name);
    await fs.mkdir(folder, { mode: 0o700 }).catch((e) => {
      if (e.code !== "EEXIST") throw e;
      throw new Error("This folder already exists. Use Open folder to add it.");
    });
    return add(folder);
  }
  async function select(id) {
    await config.write("active", `${id}\n`);
    active = id;
  }
  async function start(folder, url) {
    if (folder) {
      const remote = url ? endpoint(url) : undefined;
      const box = await add(folder);
      await select(box.id);
      connect = remote;
    } else if (!boxes.size) {
      const name = "Genesis";
      const dir = path.join(documents, "YHWH Cloud", name);
      await fs.mkdir(dir, { recursive: true, mode: 0o700 });
      await add(dir);
    }
    if (!boxes.has(active)) await select(boxes.keys().next().value);
  }

  async function request(method, args = {}) {
    switch (method) {
      case "boxes": {
        const result = {
          active,
          boxes: [...boxes.values()],
          connect,
          primary: path.join(config.primary, "settings"),
          ...(await config.settings()),
        };
        connect = undefined;
        return result;
      }
      case "create": {
        if (!args.pick) return create(args.name.trim());
        const dir = await pick();
        return dir ? add(dir) : null;
      }
      case "global":
        return config.write("settings", args.text);
      case "open": {
        const url = new URL(args.url);
        if (url.protocol !== "https:" || url.username || url.password)
          throw new Error("Use an HTTPS link.");
        return open(url.href);
      }
    }
    const box = boxes.get(args.box);
    if (!box) throw new Error("Choose a box first.");
    const local = files(box.path);
    switch (method) {
      case "select":
        return select(box.id);
      case "list":
        // A missing removable drive can leave an empty mount point behind.
        // Never report that as a successful empty listing to the sync engine.
        if (
          !(await fs
            .lstat(path.join(box.path, ".yhwh", "settings"))
            .catch(() => null))
        )
          throw new Error(
            "Box unavailable. Check the folder and its .yhwh/settings file.",
          );
        return local.list();
      case "read":
        return fs.readFile(
          (await local.readable(args.path, args.expected)).file,
          "base64",
        );
      case "write":
        return local.write(
          args.path,
          Buffer.from(args.data, "base64"),
          args.expected,
        );
      case "remove":
        return local.remove(args.path, args.expected);
      case "snippets":
        return local.snippets();
      case "settings":
        return text(await local.settings());
      case "configure":
        await atomic(await local.settings(), args.text);
        return;
      case "connection":
        return clouds.connection(box);
      case "connect":
        return clouds.connect(box, args);
      case "dav":
        return clouds.transfer(box, local, args);
      default:
        throw new Error("Unknown box operation.");
    }
  }
  return { request, start, flush: config.flush };
}

module.exports = { bridge };
