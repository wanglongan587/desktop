// Step 3: the parked card survives a Desktop restart; the human confirms the checklist revision,
// then confirm-and-complete succeeds for the node and the run.
import { writeFile } from "node:fs/promises";
import { openApp, poll, evidence, nodeRow, state, runName as defaultRunName } from "./common.mjs";

const current = await state();
const runId = process.env.RUN_ID ?? current.runId;
const runName = process.env.RUN_NAME ?? defaultRunName;
const projectName = "2733 real opencode ws";
const tag = process.env.TAG ?? "s4";

async function openNodeConversation(app) {
  if (!(await app.contains(runName))) await app.click("project in sidebar", "[role=button]", `^${projectName}`);
  await new Promise((r) => setTimeout(r, 800));
  await app.click("run in sidebar", "button,[role=button],a", runName);
  await new Promise((r) => setTimeout(r, 1000));
  const waiting = await app.page(() => [...document.querySelectorAll("[data-waiting-node-run-id]")].map((e) => e.getAttribute("data-waiting-node-run-id")));
  if (waiting.length) await app.click("waiting agent", `[data-waiting-node-run-id="${waiting[0]}"]`);
  await app.click("open node conversation", "button", "查看节点会话", true);
  await poll("checklist card visible", () => app.page(() => !!document.querySelector('[data-testid="deliverable-checklist"]')), 30_000);
  await new Promise((r) => setTimeout(r, 1200));
}

const checklist = (app) => app.page(() => { const s = document.querySelector('[data-testid="deliverable-checklist"]'); return s && { status: s.getAttribute("data-status"), text: s.innerText }; });
const controls = (app) => app.page(() => [...document.querySelectorAll('[data-testid]')].filter((e) => e.getClientRects().length && /checklist|complete|confirm|force|continue/i.test(e.getAttribute("data-testid"))).map((e) => ({ id: e.getAttribute("data-testid"), disabled: e.disabled || e.getAttribute("aria-disabled") === "true", text: e.innerText.trim().slice(0, 60) })));

const log = {};
try {
  // Launch A: the run parked with the Desktop closed; the fresh process reads the sealed state back.
  const a = await openApp(`${tag}-launch-a.log`);
  try {
    await openNodeConversation(a);
    log.afterRestart = { checklist: await checklist(a), controls: await controls(a) };
    console.log("AFTER RESTART CHECKLIST:", JSON.stringify(log.afterRestart.checklist));
    console.log("AFTER RESTART CONTROLS:", JSON.stringify(log.afterRestart.controls));
    await a.screenshot(`${evidence}/${tag}-restart-card-declared-unconfirmed.png`);
  } finally { await a.close(); }

  // Launch B: confirm the revision, then confirm-and-complete.
  const b = await openApp(`${tag}-launch-b.log`);
  try {
    await openNodeConversation(b);
    const again = await checklist(b);
    console.log("SECOND RESTART CHECKLIST STATUS:", again?.status);
    await b.click("confirm the checklist revision", '[data-testid="confirm-deliverable-checklist"]');
    const confirmed = await poll("checklist block confirmed", async () => { const c = await checklist(b); return c?.status === "confirmed" && c; }, 30_000);
    console.log("CONFIRMED CHECKLIST:", JSON.stringify(confirmed));
    console.log("CONFIRMED AT:", await b.page(() => document.querySelector('[data-testid="checklist-confirmation-at"]')?.textContent ?? null));
    log.confirmed = { checklist: confirmed, controls: await controls(b) };
    console.log("CONFIRMED CONTROLS:", JSON.stringify(log.confirmed.controls));
    const afterConfirm = await b.invoke("get_workflow_run", { runId });
    console.log("NODE AFTER CHECKLIST CONFIRM:", nodeRow(afterConfirm).status);
    await b.screenshot(`${evidence}/${tag}-card-confirmed.png`);
    await poll("confirm-and-complete becomes available", () => b.page(() => !!document.querySelector('[data-testid="confirm-agent-completion"]:not([disabled])')), 30_000);
    // Press only once the button has stopped moving: the conversation panel re-lays out while it settles.
    const position = await poll("confirm-and-complete stable", async () => {
      const read = () => b.page(() => { const e = document.querySelector('[data-testid="confirm-agent-completion"]'); if (!e || e.disabled) return null; e.scrollIntoView({ block: "nearest" }); const r = e.getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; });
      const first = await read(); if (!first) return null;
      await new Promise((r) => setTimeout(r, 150));
      const second = await read();
      return second && Math.abs(first.x - second.x) < 1 && Math.abs(first.y - second.y) < 1 ? second : null;
    });
    await b.cdp("Input.dispatchMouseEvent", { type: "mousePressed", ...position, button: "left", clickCount: 1 });
    await b.cdp("Input.dispatchMouseEvent", { type: "mouseReleased", ...position, button: "left", clickCount: 1 });
    console.log("CLICKED confirm-and-complete");
    const done = await poll("node and run succeeded", async () => {
      const detail = await b.invoke("get_workflow_run", { runId });
      const row = nodeRow(detail);
      return row.status === "succeeded" && detail.run.status === "succeeded" && { detail, row };
    }, 180_000, 1000);
    console.log("FINAL RUN:", done.detail.run.status, "| NODE:", done.row.status, "| output node:", nodeRow(done.detail, "output")?.status);
    console.log("FINAL NODE PAYLOAD:", JSON.stringify(JSON.parse(done.row.payload), null, 1).slice(0, 4000));
    log.final = done;
    await new Promise((r) => setTimeout(r, 1500));
    log.finalCard = await b.page(() => { const s = document.querySelector('[data-testid="deliverable-checklist"]'); return s && { status: s.getAttribute("data-status"), text: s.innerText }; });
    console.log("FINAL CARD:", JSON.stringify(log.finalCard));
    await b.screenshot(`${evidence}/${tag}-after-confirm-and-complete.png`);
  } finally { await b.close(); }
  await writeFile(`${evidence}/${tag}-card-flow.json`, JSON.stringify(log, null, 2));
} catch (error) {
  console.error("FAILED:", error.message);
  await writeFile(`${evidence}/${tag}-card-flow.json`, JSON.stringify(log, null, 2));
  process.exitCode = 1;
}
