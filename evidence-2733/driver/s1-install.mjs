// Step 1a: fresh data directory, install the real official/ora-space.opencode from the marketplace,
// create the project over the disposable git workspace and discover models through the plugin.
import { writeFile } from "node:fs/promises";
import { openApp, poll, evidence, agentRef, workspacePath } from "./common.mjs";

const app = await openApp("desktop-s1-install.log");
try {
  console.log("SOURCES:", JSON.stringify(await app.invoke("list_marketplace_sources", {})).slice(0, 600));
  console.log("SYNC:", JSON.stringify(await app.invoke("sync_available_plugins", {})).slice(0, 600));
  // The marketplace sync clones the registry in the background; wait for the listing to fill.
  const available = await poll("marketplace listing", async () => {
    const list = await app.invoke("list_available_plugins", {});
    return list.plugins.length > 0 && list;
  }, 240_000, 2000);
  console.log("AVAILABLE updatedAt:", available.updatedAt, "failed:", JSON.stringify(available.failedSources));
  for (const p of available.plugins) console.log(" -", p.pluginId ?? p.id, p.kind, p.version, "installed:", p.installed, "targets:", (p.targets ?? []).map((t) => t.target ?? t).join(","));
  console.log("INSTALL:", JSON.stringify(await app.invoke("install_plugin", { pluginId: agentRef, hookExecutionAcknowledged: false })).slice(0, 600));
  const installed = await poll("plugin installed", async () => {
    const list = (await app.invoke("list_installed_plugins", {})).plugins;
    return list.some((p) => p.id === agentRef) && list;
  }, 240_000, 1000);
  console.log("INSTALLED:", JSON.stringify(installed).slice(0, 1200));
  const status = await poll("opencode runtime ready", async () => {
    const s = (await app.invoke("get_agent_runtime_status", {})).statuses.find((x) => x.agentRef === agentRef);
    return (s?.status === "ready" || s?.status === "error") && s;
  }, 240_000, 1000).catch(async (e) => {
    console.log("runtime not ready:", e.message, JSON.stringify(await app.invoke("get_agent_runtime_status", {})));
    return null;
  });
  console.log("RUNTIME:", JSON.stringify(status));
  let projects = (await app.invoke("list_projects", {})).projects;
  if (projects.length === 0) {
    console.log("CREATE PROJECT:", JSON.stringify(await app.invoke("create_project", { name: "2733 real opencode ws", mainWorkspacePath: workspacePath })).slice(0, 400));
    projects = (await app.invoke("list_projects", {})).projects;
  }
  console.log("PROJECTS:", JSON.stringify(projects).slice(0, 800));
  const workspaces = (await app.invoke("list_workspaces", {})).workspaces ?? [];
  console.log("WORKSPACES:", JSON.stringify(workspaces).slice(0, 800));
  const workspaceId = workspaces[0]?.id;
  await writeFile(`${evidence}/../state.json`, JSON.stringify({ projectId: projects[0]?.id, workspaceId }, null, 2));
  const t0 = Date.now();
  const discovery = await app.invoke("discover_agent", { agentRef, workspaceId, includeCommands: false }).catch((e) => ({ error: String(e) }));
  console.log(`DISCOVER (${Date.now() - t0} ms):`, JSON.stringify(discovery).slice(0, 2500));
  await writeFile(`${evidence}/s1-discovery.json`, JSON.stringify({ available, installed, status, projects, workspaces, discovery }, null, 2));
} catch (error) {
  console.error("FAILED:", error.message);
  console.error("BODY:", (await app.bodyText().catch(() => "")).slice(0, 2000));
  await app.screenshot(`${evidence}/s1-failure.png`).catch(() => {});
  process.exitCode = 1;
} finally {
  await app.close();
}
