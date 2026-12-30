// Real-window end-to-end drive for circus run #2776 (parent #2775): malformed workflow documents
// must produce clear, locatable validation errors in the import dialog (no generic transport error),
// node indices follow the original file, and long ids wrap instead of overflowing.
// Prerequisites: vite dev server on 127.0.0.1:1420 serving the 2776 worktree; debug ora-desktop.exe
// built from the same worktree. Disposable data directory; screenshots + JSON summary.
import { writeFile, mkdir, rm } from "node:fs/promises";
import { setTimeout as delay } from "node:timers/promises";
import { launchDesktop, poll } from "./driver/lib.mjs";

const root = "D:/project/circus/.tmp-2774-e2e/run-2776";
const evidence = `${root}/evidence`;
const exe = "D:/project/circus/ora-space/desktop/.worktrees/2776-workflow-import-malformed-shape/target/debug/ora-desktop.exe";
const fixtures = "D:/project/circus/.tmp-2774-e2e";
const results = [];
function record(name, ok, detail) {
  results.push({ name, ok, detail: String(detail ?? "").slice(0, 400) });
  console.log(`${ok ? "PASS" : "FAIL"} ${name}${detail ? ` — ${String(detail).slice(0, 300)}` : ""}`);
}

const cases = [
  { tag: "A-edges-null", file: "fixture-2776-A-edges-null.json", name: "2776 A edges null", expect: /edge\[0\].*(missing|must be|is not)/i },
  { tag: "B-node-bad-id", file: "fixture-2776-B-node-bad-id.json", name: "2776 B node bad id", expect: /node\[1\].*id must be a string/i },
  { tag: "C-source-nested", file: "fixture-2776-C-source-nested.json", name: "2776 C source nested", expect: /edge\[1\].*source/i },
  { tag: "D-edge-bad-id-unknown", file: "fixture-2776-D-edge-bad-id-unknown.json", name: "2776 D edge bad id unknown target", expect: /edge\[1\]/i },
  { tag: "E-reorder-index", file: "fixture-2776-E-reorder-index.json", name: "2776 E reorder index", expect: /node\[0\].*missing id/i },
  { tag: "F-long-id", file: "fixture-2776-F-long-id.json", name: "2776 F long id", expect: /edge\[\d+\].*missing id/i, wraps: true },
];

const env = {
  ORA_DATA_DIR: `${root}/data/app_data`,
  ORA_DESKTOP_TEST_HOME: `${root}/data/home`,
  WEBVIEW2_USER_DATA_FOLDER: `${root}/data/profile`,
};
await rm(`${root}/data`, { recursive: true, force: true });
await mkdir(evidence, { recursive: true });
await poll("vite dev server 1420", async () => (await fetch("http://127.0.0.1:1420/", { signal: AbortSignal.timeout(2000) })).ok, 120_000, 1000);

const app = await launchDesktop({ executable: exe, cwd: root, env, executableLog: `${root}/desktop-e2e.log` });
try {
  await poll("shell", () => app.page(() => document.body.innerText.trim().length > 50), 90_000);
  await delay(3000);
  await app.screenshot(`${evidence}/00-shell.png`);

  async function openImportDialog(tag) {
    const alreadyThere = await app.page(() => [...document.querySelectorAll("button,[role=button]")].some((b) => b.getAttribute("aria-label") === "新建或导入工作流" && b.getClientRects().length));
    if (!alreadyThere) {
      await app.click("workflow sidebar", "button,[role=button],a", "^工作流");
      await delay(600);
    }
    await app.click("add menu", "button,[role=button]", "新建或导入工作流", true);
    await app.click("import menu item", "[role=menuitem]", "导入工作流");
    await poll("import pick stage", () => app.page(() => !!document.querySelector('input[type="file"]')));
    await delay(400);
  }
  async function dismissDialog() {
    // Reset UI state between cases: reload the page instead of relying on Escape/menu focus.
    await app.cdp("Page.reload");
    await poll("shell after reload", () => app.page(() => document.body.innerText.trim().length > 50), 60_000);
    await delay(2500);
  }

  for (const c of cases) {
    try {
      await openImportDialog(c.tag);
      await app.setFileInput(`${fixtures}/${c.file}`);
      const stage = await poll("preview or failure", async () => {
        const s = await app.page(() => {
          const d = document.querySelector('[role=dialog]');
          if (!d) return null;
          const alert = d.querySelector('[role=alert]');
          return { hasConfirm: /(^|\s)(导入|仍然导入)(\s|$)/.test(d.innerText), alert: alert?.innerText ?? null };
        });
        if (!s) return null;
        if (s.hasConfirm) return "preview";
        if (s.alert && s.alert.trim()) return "failure";
        return null;
      }, 30_000);
      await delay(500);
      await app.screenshot(`${evidence}/${c.tag}-1-${stage}.png`);
      let alertText = null;
      if (stage === "preview") {
        await app.click("confirm import", "[role=dialog] button", "^(导入|仍然导入)$");
        alertText = await poll("validation error", async () => {
          const text = await app.bodyText();
          if (text.includes("无法识别的响应")) return "GENERIC_TRANSPORT_ERROR";
          const a = await app.page(() => document.querySelector('[role=dialog] [role=alert]')?.innerText ?? null);
          return a && a.trim() ? a : null;
        }, 30_000);
      } else {
        alertText = await app.page(() => document.querySelector('[role=dialog] [role=alert]')?.innerText ?? null);
      }
      await delay(400);
      await app.screenshot(`${evidence}/${c.tag}-2-error.png`);
      const body = await app.bodyText();
      await writeFile(`${evidence}/${c.tag}-body.txt`, body);
      record(`${c.tag}: 不出现「无法识别的响应」`, alertText !== "GENERIC_TRANSPORT_ERROR" && !body.includes("无法识别的响应"), alertText);
      record(`${c.tag}: 显示明确校验错误`, !!alertText && c.expect.test(String(alertText)), alertText);
      if (c.wraps) {
        const layout = await app.page(() => {
          const d = document.querySelector('[role=dialog]');
          const a = d?.querySelector('[role=alert]');
          if (!d || !a) return null;
          const cs = getComputedStyle(a);
          return { overflow: d.scrollWidth > d.clientWidth + 1, overflowWrap: cs.overflowWrap, wordBreak: cs.wordBreak, alertOverflow: a.scrollWidth > a.clientWidth + 1 };
        });
        record(`${c.tag}: 超长 id 不横向溢出且错误文字可换行`, !!layout && !layout.overflow && !layout.alertOverflow && (layout.overflowWrap !== "normal" || layout.wordBreak !== "normal"), JSON.stringify(layout));
      }
      const list = (await app.invoke("list_workflows", {})).workflows;
      record(`${c.tag}: 未创建工作流`, !list.some((w) => w.name === c.name), `workflows=${list.length}`);
    } catch (error) {
      record(`${c.tag}: driver`, false, error.message);
      await app.screenshot(`${evidence}/${c.tag}-failure.png`).catch(() => {});
    } finally {
      await dismissDialog().catch(() => {});
    }
  }

  // Positive control: a valid document still imports, creates and publishes through the real backend.
  try {
    const goodName = "2774 e2e 正常导入";
    await openImportDialog("good");
    await app.setFileInput(`${fixtures}/fixture-valid.json`);
    await poll("import preview", () => app.contains("确认导入"), 30_000);
    await delay(600);
    await app.click("confirm import", "[role=dialog] button", "^(导入|仍然导入)$");
    const imported = await poll("workflow imported", async () => (await app.invoke("list_workflows", {})).workflows.find((w) => w.name === goodName) ?? null, 60_000);
    await delay(1500);
    await app.screenshot(`${evidence}/good-imported.png`);
    const draft = await app.invoke("get_workflow", { workflowId: imported.id });
    const graph = JSON.parse(draft.draft.graph);
    record("合法文档导入成功且图完整（创建 + 发布，真实后端）", graph.nodes.length === 6 && graph.edges.length === 6, `nodes=${graph.nodes.length} edges=${graph.edges.length}`);
  } catch (error) {
    record("合法文档导入（正例）", false, error.message);
    await app.screenshot(`${evidence}/good-failure.png`).catch(() => {});
  }
} finally {
  await app.close();
}
await writeFile(`${evidence}/summary.json`, JSON.stringify({ results, at: new Date().toISOString() }, null, 2));
const failed = results.filter((r) => !r.ok).length;
console.log(`\nSUMMARY: ${results.length - failed}/${results.length} passed`);
process.exit(failed ? 1 : 0);
