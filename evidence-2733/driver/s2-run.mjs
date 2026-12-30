// Step 1b/2: import the v10 workflow through the real UI, start the run against the real
// official/ora-space.opencode plugin (system OpenCode CLI), wait until the agent node parks with a
// checklist the model declared through the host MCP tool, then show the card.
import { writeFile } from "node:fs/promises";
import { openApp, poll, evidence, root, nodeRow } from "./common.mjs";

const workflowFile = process.env.WORKFLOW_FILE ?? "workflow-2733-v10.json";
const workflowName = process.env.WORKFLOW_NAME ?? "2733 real opencode checklist";
const runName = process.env.RUN_NAME ?? "2733 真实 OpenCode 清单验收";
const tag = process.env.TAG ?? "s2";
const app = await openApp(`desktop-${tag}-run.log`);
try {
  const { workspaceId } = await (await import("./common.mjs")).state();
  let workflows = (await app.invoke("list_workflows", {})).workflows;
  if (!workflows.some((w) => w.name === workflowName)) {
    await app.click("workflow sidebar", "button,[role=button],a", "^工作流");
    await app.click("add menu", "button,[role=button]", "新建或导入工作流", true);
    await app.click("import menu item", "[role=menuitem]", "导入工作流");
    await poll("import pick stage", () => app.page(() => !!document.querySelector('input[type="file"]')));
    await app.setFileInput(`${root}/${workflowFile}`);
    await poll("import preview", () => app.contains("确认导入"), 30_000);
    await new Promise((r) => setTimeout(r, 800));
    await app.screenshot(`${evidence}/${tag}-01-import-preview-v10.png`);
    console.log("PREVIEW TEXT:", (await app.bodyText()).slice(0, 1200).replace(/\n+/g, " | "));
    await app.click("confirm import", "[role=dialog] button", "^导入$");
    await poll("workflow imported", async () => (await app.invoke("list_workflows", {})).workflows.some((w) => w.name === workflowName), 60_000);
    await new Promise((r) => setTimeout(r, 2500));
    workflows = (await app.invoke("list_workflows", {})).workflows;
  }
  const workflow = workflows.find((w) => w.name === workflowName);
  console.log("WORKFLOW:", JSON.stringify(workflow));
  const draft = await app.invoke("get_workflow", { workflowId: workflow.id });
  const graph = JSON.parse(draft.draft.graph);
  const agentConfig = graph.nodes.find((n) => n.id === "writer").data.agentConfig;
  console.log("AGENT CONFIG:", JSON.stringify(agentConfig));

  const run = await app.invoke("create_workflow_run", { workspaceId, workflowId: workflow.id, locale: "zh-CN", name: runName });
  console.log("RUN:", run.run?.id, run.run?.status);
  await writeFile(`${root}/state.json`, JSON.stringify({ workspaceId, workflowId: workflow.id, runId: run.run.id }, null, 2));
  await app.invoke("start_workflow_run", { runId: run.run.id });
  const t0 = Date.now();
  let lastStatus = "";
  let parkedWithoutChecklistAt = 0;
  const parked = await poll("agent node parked with a declared checklist", async () => {
    const detail = await app.invoke("get_workflow_run", { runId: run.run.id });
    if (detail.run.status === "failed") throw new Error(`run failed: ${detail.run.error}`);
    const row = nodeRow(detail);
    const payload = JSON.parse(row?.payload ?? "{}");
    const marker = `${detail.run.status}/${row?.status}/${payload.deliverableChecklist?.current?.revision ?? "-"}`;
    if (marker !== lastStatus) { console.log(`[${Date.now() - t0} ms]`, marker); lastStatus = marker; }
    if (row?.status === "pending" && payload.deliverableChecklist?.current) return { row, payload, run: detail.run, elapsed: Date.now() - t0 };
    // A parked turn without a declaration stays that way; stop waiting after a short grace period.
    if (row?.status === "pending" && payload.completion?.parkKind) {
      parkedWithoutChecklistAt ||= Date.now();
      if (Date.now() - parkedWithoutChecklistAt > 15_000) throw new Error(`parked without a checklist: ${JSON.stringify(payload.completion)}`);
    }
    return null;
  }, 15 * 60_000, 2000);
  console.log(`PARKED after ${parked.elapsed} ms; run status ${parked.run.status}`);
  console.log("NODE PAYLOAD:", JSON.stringify(parked.payload, null, 2).slice(0, 5000));
  console.log("NODE INPUT:", String(parked.row.input).slice(0, 600));
  console.log("NODE OUTPUT:", String(parked.row.output).slice(0, 800));
  await writeFile(`${evidence}/${tag}-parked-payload.json`, JSON.stringify(parked, null, 2));

  await app.click("run in sidebar", "button,[role=button],a", runName);
  await poll("checklist card visible", () => app.page(() => !!document.querySelector('[data-testid="deliverable-checklist"]')), 30_000);
  await new Promise((r) => setTimeout(r, 1500));
  console.log("CHECKLIST:", JSON.stringify(await app.page(() => { const s = document.querySelector('[data-testid="deliverable-checklist"]'); return { status: s.getAttribute("data-status"), text: s.innerText }; })));
  console.log("CONTROLS:", JSON.stringify(await app.page(() => [...document.querySelectorAll('[data-testid]')].filter((e) => e.getClientRects().length && /checklist|complete|confirm|force|continue/i.test(e.getAttribute("data-testid"))).map((e) => ({ id: e.getAttribute("data-testid"), disabled: e.disabled || e.getAttribute("aria-disabled") === "true", text: e.innerText.trim().slice(0, 60) })))));
  await app.screenshot(`${evidence}/${tag}-02-card-declared-unconfirmed.png`);
} catch (error) {
  console.error("FAILED:", error.message);
  console.error("BODY:", (await app.bodyText().catch(() => "")).slice(0, 2500));
  await app.screenshot(`${evidence}/${tag}-failure.png`).catch(() => {});
  process.exitCode = 1;
} finally {
  await app.close();
}
