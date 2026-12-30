// Minimal CDP driver for a debug ora-desktop.exe launched with a disposable data directory.
import { spawn } from "node:child_process";
import { once } from "node:events";
import { mkdir, writeFile } from "node:fs/promises";
import { createServer } from "node:net";
import path from "node:path";
import { setTimeout as delay } from "node:timers/promises";

export async function poll(description, read, timeout = 30_000, interval = 300) {
  const deadline = Date.now() + timeout;
  let last;
  do {
    try {
      last = await read();
      if (last) return last;
    } catch (error) {
      last = error;
    }
    await delay(interval);
  } while (Date.now() < deadline);
  throw new Error(`Timed out: ${description} (last: ${String(last)})`);
}

async function unusedPort() {
  const reserve = createServer().listen(0, "127.0.0.1");
  await once(reserve, "listening");
  const { port } = reserve.address();
  await new Promise((resolve, reject) =>
    reserve.close((error) => (error ? reject(error) : resolve())),
  );
  return port;
}

export async function launchDesktop({ executable, cwd, env, executableLog }) {
  const port = await unusedPort();
  const log = await import("node:fs").then((fs) => fs.createWriteStream(executableLog, { flags: "a" }));
  const desktop = spawn(path.resolve(executable), [], {
    cwd,
    env: {
      ...process.env,
      WEBVIEW2_USER_DATA_FOLDER: env.WEBVIEW2_USER_DATA_FOLDER,
      WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: `--remote-debugging-address=127.0.0.1 --remote-debugging-port=${port}`,
      ...env,
    },
    stdio: ["ignore", "pipe", "pipe"],
    windowsHide: true,
  });
  desktop.stdout.pipe(log);
  desktop.stderr.pipe(log);
  const exited = once(desktop, "exit");
  const debuggerUrl = await poll(
    "Desktop WebView",
    async () => {
      if (desktop.exitCode !== null) throw new Error(`Desktop exited with ${desktop.exitCode}`);
      const tabs = await fetch(`http://127.0.0.1:${port}/json/list`)
        .then((response) => response.json())
        .catch(() => []);
      return tabs.find((tab) => tab.type === "page" && tab.url.startsWith("http://127.0.0.1:1421"))?.webSocketDebuggerUrl;
    },
    90_000,
  );
  const socket = new WebSocket(debuggerUrl);
  const handshake = new AbortController();
  const handshakeTimer = setTimeout(() => handshake.abort(), 12_000);
  try {
    await once(socket, "open", { signal: handshake.signal });
  } finally {
    clearTimeout(handshakeTimer);
  }
  let id = 0;
  function cdp(method, params) {
    const requestId = ++id;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        socket.removeEventListener("message", receive);
        reject(new Error(`WebView did not respond to ${method}`));
      }, 600_000);
      function receive({ data }) {
        const response = JSON.parse(data);
        if (response.id !== requestId) return;
        clearTimeout(timer);
        socket.removeEventListener("message", receive);
        const problem = response.error ?? response.result?.exceptionDetails;
        if (problem) {
          reject(new Error(problem.exception?.description ?? problem.message ?? problem.text));
        } else {
          resolve(response.result);
        }
      }
      socket.addEventListener("message", receive);
      socket.send(JSON.stringify({ id: requestId, method, params }));
    });
  }
  async function page(fn, ...args) {
    const { result } = await cdp("Runtime.evaluate", {
      expression: `(${fn})(...${JSON.stringify(args)})`,
      awaitPromise: true,
      returnByValue: true,
    });
    return result.value;
  }
  async function invoke(command, request) {
    return page(
      async (method, request) => {
        try {
          return { value: await window.__TAURI_INTERNALS__.invoke(method, { request }) };
        } catch (error) {
          return { error: typeof error === "string" ? error : JSON.stringify(error) };
        }
      },
      command,
      request,
    ).then(({ value, error }) => {
      if (error) throw new Error(`${command}: ${error}`);
      return value;
    });
  }
  async function screenshot(file) {
    await mkdir(path.dirname(file), { recursive: true });
    const { data } = await cdp("Page.captureScreenshot", { format: "png" });
    await writeFile(file, Buffer.from(data, "base64"));
    return file;
  }
  const contains = (text) => page((text) => document.body.innerText.includes(text), text);
  const bodyText = () => page(() => document.body.innerText);
  function findPoint(selector, text, accessible = false) {
    return page((selector, text, accessible) => {
      const element = [...document.querySelectorAll(selector)].find((candidate) => {
        const label = accessible
          ? candidate.getAttribute("aria-label")
          : candidate.textContent;
        return (
          candidate.getClientRects().length &&
          !candidate.disabled &&
          candidate.getAttribute("aria-disabled") !== "true" &&
          (!text || new RegExp(text).test(label?.trim()))
        );
      });
      if (!element) return null;
      element.scrollIntoView({ block: "nearest", inline: "nearest" });
      const rect = element.getBoundingClientRect();
      return { x: rect.x + rect.width / 2, y: rect.y + rect.height / 2 };
    }, selector, text, accessible);
  }
  async function click(label, selector, text, accessible = false) {
    const position = await poll(label, () => findPoint(selector, text, accessible));
    await cdp("Input.dispatchMouseEvent", { type: "mousePressed", ...position, button: "left", clickCount: 1 });
    await cdp("Input.dispatchMouseEvent", { type: "mouseReleased", ...position, button: "left", clickCount: 1 });
  }
  async function setFileInput(file) {
    const { root } = await cdp("DOM.getDocument", { depth: 1 });
    const { nodeId } = await cdp("DOM.querySelector", { nodeId: root.nodeId, selector: 'input[type="file"]' });
    if (!nodeId) throw new Error("no file input");
    await cdp("DOM.setFileInputFiles", { nodeId, files: [file] });
  }
  async function close() {
    socket.close();
    if (desktop.exitCode === null) desktop.kill();
    await exited.catch(() => {});
  }
  return { cdp, page, invoke, screenshot, contains, bodyText, click, setFileInput, close, desktop, socket };
}
