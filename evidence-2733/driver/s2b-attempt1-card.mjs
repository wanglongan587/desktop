// Attempt 1 (prompt v1) ended without a checklist: capture the card's `missing` state as evidence.
import { openApp, poll, evidence, runName } from "./common.mjs";
const app = await openApp("desktop-s2b.log");
try {
  await app.click("project in sidebar", "[role=button]", "^2733 real opencode ws");
  await new Promise((r) => setTimeout(r, 800));
  await app.click("run in sidebar", "button,[role=button],a", runName);
  await new Promise((r) => setTimeout(r, 1000));
  const waiting = await app.page(() => [...document.querySelectorAll("[data-waiting-node-run-id]")].map((e) => e.getAttribute("data-waiting-node-run-id")));
  console.log("WAITING:", JSON.stringify(waiting));
  if (waiting.length) await app.click("waiting agent", `[data-waiting-node-run-id="${waiting[0]}"]`);
  await app.click("open node conversation", "button", "查看节点会话", true);
  await new Promise((r) => setTimeout(r, 2500));
  console.log("CHECKLIST:", JSON.stringify(await app.page(() => { const s = document.querySelector('[data-testid="deliverable-checklist"]'); return s && { status: s.getAttribute("data-status"), text: s.innerText }; })));
  console.log("CONTROLS:", JSON.stringify(await app.page(() => [...document.querySelectorAll('[data-testid]')].filter((e) => e.getClientRects().length && /checklist|complete|confirm|force|continue/i.test(e.getAttribute("data-testid"))).map((e) => ({ id: e.getAttribute("data-testid"), disabled: e.disabled || e.getAttribute("aria-disabled") === "true", text: e.innerText.trim().slice(0, 60) })))));
  await app.screenshot(`${evidence}/03-attempt1-prompt-v1-card-missing.png`);
} catch (e) { console.error("FAILED:", e.message); await app.screenshot(`${evidence}/s2b-failure.png`).catch(() => {}); process.exitCode = 1; }
finally { await app.close(); }
