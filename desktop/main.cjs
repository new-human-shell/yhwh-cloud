const {
  app,
  BrowserWindow,
  Menu,
  ipcMain,
  dialog,
  shell,
  safeStorage,
  protocol,
  net,
} = require("electron");
const { mkdirSync, existsSync } = require("node:fs");
const path = require("node:path");
const { pathToFileURL } = require("node:url");
const { bridge } = require("./bridge.cjs");

const home = app.getPath("home");
const state = path.join(home, ".local", "share", "yhwh-cloud");
const cache = path.join(home, ".cache", "yhwh-cloud");
for (const dir of [state, cache])
  mkdirSync(dir, { recursive: true, mode: 0o700 });
app.setPath("userData", state);
app.setPath("sessionData", state); // IndexedDB holds the durable last-synced revision.
app.commandLine.appendSwitch("disk-cache-dir", cache);
app.commandLine.appendSwitch("disable-gpu-shader-disk-cache");
app.setName("YHWH Cloud");
const source = existsSync(path.join(__dirname, "box", "index.html"));
const assets = path.resolve(__dirname, source ? "box" : "../dist/box");
const icon = path.resolve(
  __dirname,
  source ? "icons/logo-dock.png" : "../client/images/logo-dock.png",
);
const entry = "yhwh://cloud/index.html";
protocol.registerSchemesAsPrivileged([
  {
    scheme: "yhwh",
    privileges: {
      standard: true,
      secure: true,
      supportFetchAPI: true,
      stream: true,
    },
  },
]);

function serve() {
  protocol.handle("yhwh", async (request) => {
    const url = new URL(request.url);
    const name = decodeURIComponent(url.pathname.slice(1));
    if (
      url.host !== "cloud" ||
      name
        .split("/")
        .some(
          (segment) =>
            !segment || segment.startsWith(".") || /[\\:\0]/.test(segment),
        )
    )
      return new Response(null, { status: 404 });
    const response = await net.fetch(
      pathToFileURL(path.join(assets, name)).href,
    );
    const headers = new Headers(response.headers);
    headers.set(
      "Content-Security-Policy",
      [
        "default-src 'none'",
        "script-src 'self'",
        "style-src 'self' 'unsafe-inline'",
        "img-src 'self' data: blob:",
        "media-src 'self' blob: data:",
        "font-src 'self' data:",
        "connect-src 'self' blob:",
        "worker-src 'self' blob:",
        "frame-src blob:",
        "form-action 'none'",
        "base-uri 'none'",
        "object-src 'none'",
      ].join("; "),
    );
    return new Response(response.body, { status: response.status, headers });
  });
}

let win, cloud;
async function flush() {
  if (!win.webContents.isCrashed()) {
    await win.webContents.executeJavaScript("window.flushBox?.();");
  }
  await cloud.flush();
}
function report(error) {
  dialog.showErrorBox("YHWH Cloud", error.message);
}

function options(argv, cwd) {
  const arg = (flag) =>
    argv.includes(flag) ? argv[argv.indexOf(flag) + 1] : undefined;
  const folder = arg("--folder");
  return { folder: folder && path.resolve(cwd, folder), url: arg("--connect") };
}
async function launch() {
  serve();
  if (process.platform !== "darwin") Menu.setApplicationMenu(null);
  else
    Menu.setApplicationMenu(
      Menu.buildFromTemplate([
        { role: "appMenu" },
        { role: "editMenu" },
        { role: "windowMenu" },
      ]),
    );
  const documents = app.getPath("documents");
  cloud = await bridge({
    home,
    documents,
    state,
    storage: safeStorage,
    open: (url) => shell.openExternal(url),
    pick: async () => {
      const result = await dialog.showOpenDialog(win, {
        title: "Open a folder as a box",
        properties: ["openDirectory", "createDirectory"],
        defaultPath: existsSync("/mnt/horeb") ? "/mnt/horeb" : documents,
      });
      return result.filePaths[0];
    },
  });
  await cloud.start(initial.folder, initial.url);
  win = new BrowserWindow({
    width: 1270,
    height: 840,
    minWidth: 380,
    minHeight: 440,
    show: false,
    title: "YHWH Cloud",
    icon,
    backgroundColor: "#2d353b",
    webPreferences: {
      preload: path.join(__dirname, "preload.cjs"),
      contextIsolation: true,
      sandbox: true,
      backgroundThrottling: false,
      nodeIntegration: false,
      spellcheck: true,
    },
  });
  const page = win.webContents;
  page.session.setPermissionRequestHandler((_wc, _perm, reply) => reply(false));
  page.setWindowOpenHandler(() => ({ action: "deny" }));
  page.on("will-navigate", (e) => e.preventDefault());
  ipcMain.handle("cloud", (event, method, args) => {
    if (
      event.sender !== page ||
      event.senderFrame !== page.mainFrame ||
      event.senderFrame.url.split("#")[0] !== entry
    )
      throw new Error("Untrusted page.");
    return cloud.request(method, args);
  });
  let closing = false;
  win.on("close", async (event) => {
    event.preventDefault();
    if (closing) return;
    closing = true;
    try {
      await flush();
      win.destroy();
      app.quit();
    } catch (error) {
      closing = false;
      report(error);
    }
  });
  win.once("ready-to-show", () => win.show());
  await win.loadURL(entry);
}

// Chromium may reorder the second invocation's flags. Pass the parsed pair
// through Electron's structured lock data so the correct folder gets the URL.
const initial = options(process.argv, process.cwd());
if (app.requestSingleInstanceLock(initial)) {
  let ready = app
    .whenReady()
    .then(launch)
    .catch((error) => {
      report(error);
      app.exit(1);
    });
  app.on("second-instance", (_event, _argv, _cwd, { folder, url }) => {
    ready = ready
      .then(async () => {
        if (win.isMinimized()) win.restore();
        win.show();
        win.focus();
        if (!folder) return;
        await flush();
        await cloud.start(folder, url);
        await win.loadURL(entry);
      })
      .catch(report);
  });
} else app.quit();
