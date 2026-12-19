const fs = require("node:fs");
const path = require("node:path");
const { spawn, execFileSync } = require("node:child_process");

function electron() {
  if (process.env.YHWH_ELECTRON) return process.env.YHWH_ELECTRON;
  if (process.platform === "linux" && fs.existsSync("/etc/NIXOS")) {
    const result = execFileSync(
      "nix-build",
      ["<nixpkgs>", "-A", "electron", "--no-out-link"],
      { encoding: "utf8" },
    );
    return path.join(result.trim().split("\n").at(-1), "bin", "electron");
  }
  return require("electron");
}
delete process.env.ELECTRON_RUN_AS_NODE;
spawn(electron(), [__dirname, ...process.argv.slice(2)], {
  stdio: "inherit",
}).on("exit", (code) => {
  process.exitCode = code ?? 1;
});
