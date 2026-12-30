// Real-window end-to-end drive for circus run #2774 (parent #2753): workflow file import.
// Prerequisites: vite dev server on 127.0.0.1:1420 serving the fixed worktree, and the debug
// ora-desktop.exe built from the same worktree. Disposable data directory; screenshots + JSON summary.
import { writeFile, mkdir, rm } from "node:fs/promises";
import { setTimeout as delay } from "node:timers/promises";
import { launchDesktop, poll } from "./driver/lib.mjs";

const root = "D:/project/circus/.tmp-2774-e2e/run";
const evidence = `${root}/evidence`;
const exe = "D:/project/circus/ora-space/desktop/.worktrees/2774-workflow-import-edge-id-validation/target/debug/ora-desktop.exe";
const results = [];
function record(name, ok, detail) {
  results.push({ name, ok, detail });
  console.log(`${ok ? "PASS" : "FAIL"} ${name}${detail ? ` — ${detail}` : ""}`);
}

const env = {
  ORA_DATA_DIR: `${root}/data/app_data`,
  ORA_DESKTOP_TEST_HOME: `${root}/data/home`,
  WEBVIEW2_USER_DATA_FOLDER: `${root}/data/profile`,
};

await rm(`${root}/data`, { recursive: true, force: true });
await mkdir(evidence, { recursive: true });

// Wait for the vite dev server that the debug exe loads.
await poll("vite dev server 1420", async () => {
  const r = await fetch("http://127.0.0.1:1420/", { signal: AbortSignal.timeout(2000) });
  return r.ok;
}, 120_000, 1000);

const app = await launchDesktop({ executable: exe, cwd: root, env, executableLog: `${root}/desktop-e2e.log` });
try {
  await poll("shell", () => app.page(() => document.body.innerText.trim().length > 50), 90_000);
  await delay(3000);
  await app.screenshot(`${evidence}/00-shell.png`);
  console.log("SHELL:", (await app.bodyText()).slice(0, 600).replace(/\n+/g, " | "));

  async function openImportDialog(tag) {
    const alreadyThere = await app.page(() => [...document.querySelectorAll("button,[role=button]")].some((b) => b.getAttribute("aria-label") === "新建或导入工作流" && b.getClientRects().length));
    if (!alreadyThere) {
      await app.click("workflow sidebar", "button,[role=button],a", "^工作流");
      await delay(600);
    }
    await app.click("add menu", "button,[role=button]", "新建或导入工作流", true);
    await app.click("import menu item", "[role=menuitem]", "导入工作流");
    await poll("import pick stage", () => app.page(() => !!document.querySelector('input[type="file"]')));
    await delay(500);
    await app.screenshot(`${evidence}/${tag}-01-pick.png`);
  }

  async function dismissDialog() {
    await app.pressKey("Escape");
    await delay(600);
    const still = await app.page(() => !!document.querySelector('[role=dialog]'));
    if (still) {
      await app.click("dialog close", "[role=dialog] button", "^(关闭|Close|×|✕)$");
      await delay(500);
    }
  }

  // ---------- Case 1 (the bug): edge without id must give a clear validation error ----------
  const badName = "2774 e2e 缺 edge id";
  await openImportDialog("bad");
  await app.setFileInput("D:/project/circus/.tmp-2774-e2e/fixture-edge-missing-id.json");
  // The envelope parser does not reject missing ids, so preview is expected to succeed.
  await poll("import preview", () => app.contains("确认导入"), 30_000);
  await delay(800);
  await app.screenshot(`${evidence}/bad-02-preview.png`);
  record("缺 id 的 edge 文件能通过预览（复现 #2753 前提）", true, "预览显示「确认导入」");
  await app.click("confirm import", "[role=dialog] button", "^(导入|仍然导入)$");
  // Expect a visible validation error; the generic transport message must be gone.
  const errorText = await poll("import validation error", async () => {
    const text = await app.bodyText();
    if (text.includes("无法识别的响应")) return "GENERIC_TRANSPORT_ERROR";
    const dialog = await app.page(() => {
      const d = document.querySelector('[role=dialog]');
      if (!d) return null;
      const alert = d.querySelector('[role=alert]');
      return { text: d.innerText, alert: alert?.innerText ?? null };
    });
    if (dialog?.alert && dialog.alert.trim().length > 0) return dialog.alert;
    return null;
  }, 30_000);
  await delay(500);
  await app.screenshot(`${evidence}/bad-03-after-confirm.png`);
  const bodyAfter = await app.bodyText();
  await writeFile(`${evidence}/bad-03-body.txt`, bodyAfter);
  record("确认后不再出现「Ora 返回了无法识别的响应」", errorText !== "GENERIC_TRANSPORT_ERROR" && !bodyAfter.includes("无法识别的响应"), String(errorText).slice(0, 300));
  const identifiesEdge = /edge|边/i.test(String(errorText)) && /id|ID/.test(String(errorText));
  record("校验错误明确指出 edge 的 id 问题", identifiesEdge, String(errorText).slice(0, 300));
  const workflows1 = (await app.invoke("list_workflows", {})).workflows;
  record("非法文件未被创建工作流", !workflows1.some((w) => w.name === badName), `workflows=${workflows1.length}`);
  await dismissDialog();

  // ---------- Case 2 (positive control): a valid document imports and publishes ----------
  const goodName = "2774 e2e 正常导入";
  await openImportDialog("good");
  await app.setFileInput("D:/project/circus/.tmp-2774-e2e/fixture-valid.json");
  await poll("import preview", () => app.contains("确认导入"), 30_000);
  await delay(800);
  await app.screenshot(`${evidence}/good-01-preview.png`);
  await app.click("confirm import", "[role=dialog] button", "^(导入|仍然导入)$");
  const imported = await poll("workflow imported", async () => {
    const list = (await app.invoke("list_workflows", {})).workflows;
    return list.find((w) => w.name === goodName) ?? null;
  }, 60_000);
  await delay(2500);
  await app.screenshot(`${evidence}/good-02-imported.png`);
  record("合法文档导入成功（创建 + 发布，真实后端）", !!imported, JSON.stringify(imported));
  if (imported) {
    const draft = await app.invoke("get_workflow", { workflowId: imported.id });
    const graph = JSON.parse(draft.draft.graph);
    record("导入后的图保留全部节点与边", graph.nodes.length === 6 && graph.edges.length === 6, `nodes=${graph.nodes.length} edges=${graph.edges.length}`);
    const published = await app.invoke("list_workflow_versions", { workflowId: imported.id }).catch(() => null);
    console.log("VERSIONS:", JSON.stringify(published).slice(0, 400));
    await writeFile(`${evidence}/good-03-draft.json`, JSON.stringify(draft, null, 2));
  }
} catch (error) {
  console.error("DRIVER ERROR:", error.message);
  await app.screenshot(`${evidence}/failure.png`).catch(() => {});
  await writeFile(`${evidence}/failure-body.txt`, await app.bodyText().catch(() => "")).catch(() => {});
  record("driver 无异常", false, error.message);
} finally {
  await app.close();
}

await writeFile(`${evidence}/summary.json`, JSON.stringify({ results, at: new Date().toISOString() }, null, 2));
const failed = results.filter((r) => !r.ok);
console.log(`\nSUMMARY: ${results.length - failed.length}/${results.length} passed`);
process.exit(failed.length ? 1 : 0);
