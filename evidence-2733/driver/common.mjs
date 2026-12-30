// Shared setup for the #2733 real-OpenCode acceptance drive: one disposable data directory,
// the debug Desktop at upstream/main fa1c73c24 and the system OpenCode CLI as the plugin binary.
import { readFile } from "node:fs/promises";
import { launchDesktop, poll } from "./lib.mjs";

export const root = "C:/Users/wanglongan/AppData/Local/Temp/ora-2733-evidence";
export const evidence = `${root}/evidence`;
export const data = `${root}/data`;
export const workspacePath = `${root}/ws`;
export const exe = "D:/project/circus/ora-space/desktop/.worktrees/2710-checklist-e2e-editor-card/target/debug/ora-desktop.exe";
// The official plugin's documented override: run the CLI already on this machine instead of the
// bundled one, so the evidence names the system OpenCode version.
export const systemOpenCode = "C:/Users/wanglongan/AppData/Roaming/npm/node_modules/opencode-ai/bin/opencode.exe";
export const agentRef = "official/ora-space.opencode";
export const workflowName = "2733 real opencode checklist";
export const runName = "2733 真实 OpenCode 清单验收";

export const env = {
  ORA_DATA_DIR: `${data}/app_data`,
  ORA_DESKTOP_TEST_HOME: `${data}/home`,
  WEBVIEW2_USER_DATA_FOLDER: `${data}/profile`,
  ORA_OPENCODE_BIN: systemOpenCode,
};

export { launchDesktop, poll };

export async function openApp(logName) {
  const app = await launchDesktop({ executable: exe, cwd: root, env, executableLog: `${root}/${logName}` });
  await poll("shell", () => app.page(() => document.body.innerText.trim().length > 50), 90_000);
  await new Promise((r) => setTimeout(r, 2500));
  return app;
}

export async function state() {
  return JSON.parse(await readFile(`${root}/state.json`, "utf8"));
}

export function nodeRow(detail, nodeId = "writer", iteration = 0) {
  return detail.nodes.find((row) => row.nodeId === nodeId && (row.iteration ?? 0) === iteration);
}
