const fs = require("node:fs/promises");
const path = require("node:path");
const { promisify } = require("node:util");
const run = promisify(require("node:child_process").execFile);
const { atomic, text, plain } = require("./files.cjs");

const entries = ["settings", "boxes", "active", "clouds"];
async function ensure(directory) {
  await fs.mkdir(directory, { recursive: true, mode: 0o700 });
  if (!(await fs.lstat(directory)).isDirectory())
    throw new Error(`Expected config directory: ${directory}`);
  return fs.realpath(directory);
}

function prefixes(home, env) {
  const expand = (value) => value?.replace(/^~(?=[\\/]|$)/, () => home);
  const etc = (prefix) => path.join(prefix, "etc", "yhwh-cloud");
  const prefix = expand(env.PREFIX);
  const sources = (env.PREFIXES || "")
    .split(path.delimiter)
    .map(expand)
    .filter((p) => path.isAbsolute(p));
  return {
    preferred: prefix && path.isAbsolute(prefix) ? etc(prefix) : undefined,
    home: path.join(home, ".config", "yhwh-cloud"),
    defaults: [...new Set(sources.map(etc))],
  };
}

// The personal prefix owns the files once it exists. Seed missing files
// from the old home config without replacing anything already at the prefix.
async function configure(home, env = process.env) {
  const dirs = prefixes(home, env);
  const fallback = await ensure(dirs.home);
  let primary = fallback;
  let writable = true;
  if (dirs.preferred) {
    try {
      // A typo in PREFIX should not create a new prefix.
      await fs.access(path.dirname(path.dirname(dirs.preferred)));
      primary = await ensure(dirs.preferred);
      await fs.access(primary, fs.constants.W_OK);
    } catch (error) {
      if (!["ENOENT", "EACCES", "EPERM", "EROFS"].includes(error.code))
        throw error;
      writable = primary === fallback;
    }
  }
  const inherited = dirs.defaults
    .filter((dir) => dir !== dirs.preferred && dir !== dirs.home)
    .reverse();
  const copy = async (src, dst, file) => {
    const source = path.join(src, file);
    if (await plain(source))
      await atomic(path.join(dst, file), await fs.readFile(source));
  };
  let queue = Promise.resolve();
  function mirror() {
    if (primary === fallback || !writable) return;
    queue = queue
      .then(async () => {
        const files = [];
        for (const name of entries) {
          const source = path.join(primary, name);
          if (await plain(source)) files.push(source);
        }
        if (!files.length) return;
        try {
          await run("rsync", [
            "--checksum",
            "--perms",
            "--times",
            "--",
            ...files,
            fallback + path.sep,
          ]);
        } catch (error) {
          if (error.code !== "ENOENT")
            console.warn("rsync failed, using local copies", error.message);
          for (const file of entries) await copy(primary, fallback, file);
        }
      })
      .catch((error) =>
        console.error("Could not mirror YHWH Cloud settings:", error.message),
      );
  }
  if (primary !== fallback && writable) {
    for (const file of entries) {
      if (!(await plain(path.join(primary, file))))
        await copy(fallback, primary, file);
    }
    mirror();
  }

  async function read(file) {
    const selected = path.join(primary, file);
    return text((await plain(selected)) ? selected : path.join(fallback, file));
  }
  async function write(file, contents) {
    if (!writable && (await plain(path.join(primary, file))))
      throw new Error(`The active prefix is read-only: ${primary}`);
    await atomic(path.join(writable ? primary : fallback, file), contents);
    mirror();
  }
  async function settings() {
    const personal = await read("settings");
    const layers = [];
    for (const dir of inherited) {
      try {
        layers.push(await text(path.join(dir, "settings")));
      } catch (error) {
        if (error.code !== "EACCES") throw error;
      }
    }
    return {
      personal,
      global: [...layers, personal].filter(Boolean).join("\n"),
    };
  }
  return { read, write, settings, primary, flush: () => queue };
}

module.exports = { configure, prefixes };
