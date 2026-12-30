# circus #2733（parent #1159）真实外部 Agent 端到端验收证据

结论：**通过**。真实 OpenCode（系统 CLI 1.19.6）经官方 `official/ora-space.opencode` 插件接入 Desktop，在首轮通过宿主 MCP 工具 `ora_declare_workflow_checklist` 声明运行时交付物清单；节点停靠后 `confirmation` 为 null；关闭并重启 Desktop 后卡片仍显示已声明清单；「确认清单」→「确认并完成」后节点与运行成功，SQLite 中 `confirmation`（by human）与 `current` 的 digest/items 一致，payload 没有 `completion_forced`。

## 版本

| 组件 | 版本 / 摘要 |
| --- | --- |
| Desktop | debug `ora-desktop.exe`，worktree `2710-checklist-e2e-editor-card`（upstream/main `fa1c73c24` + 2 个仅 e2e 的提交 `6a744f5c9`、`b364764d3`），`devUrl` 为 `http://127.0.0.1:1421` |
| 前端 | 同一 worktree 的 `deno task --filter @ora/desktop dev --port 1421` |
| OpenCode CLI | 系统 `opencode` 1.19.6（`C:/Users/wanglongan/AppData/Roaming/npm/node_modules/opencode-ai/bin/opencode.exe`），通过插件文档化的 `ORA_OPENCODE_BIN` 指定；插件日志里 31 次 `spawning the OpenCode CLI via override` 都指向该路径 |
| 插件 | `official/ora-space.opencode` 0.7.0-opencode2.2，从 `https://github.com/ora-space/marketplace` 经 Desktop `install_plugin` 安装 Windows target `x86_64-pc-windows-msvc` |
| 包摘要 | `.orax` sha256 `f61eaea3b6be5f8ce49102ade774f750f13e18cbbd2783d8e8abb57cbcd88a49`（与 registry `orax.toml` 一致）；安装后 `main.js` sha256 `67c719fa…834a`，详见 `package-digests.txt` |
| 模型 | OpenCode 本机已有配置（`~/.config/opencode/opencode.jsonc`），未写入任何 Key；插件以 platform route（`platformRoute: false`，无 Ora 模型网关）运行，`discover_agent` 返回本机模型列表，工作流固定 `magpie/group/dynamic`（本机默认模型） |

## 复现步骤

1. 一次性目录 `%LOCALAPPDATA%/Temp/ora-2733-evidence/`：`data/`（`ORA_DATA_DIR`、`ORA_DESKTOP_TEST_HOME`、`WEBVIEW2_USER_DATA_FOLDER`）、`ws/`（git 工作区，初始提交含占位内容的 `reports/summary.md`、`reports/kept.md`）。
2. `driver/s1-install.mjs`：启动 Desktop（CDP 驱动真实窗口）→ `sync_available_plugins` → `install_plugin official/ora-space.opencode` → 等 runtime `ready` → `create_project` 指向 `ws/` → `discover_agent`。输出见 `00-install-and-discovery.json`，`logs/desktop-s1-install.log`、`logs/opencode-plugin.log`。
3. `driver/s2-run.mjs`：经真实 UI「导入工作流」导入 `workflow/workflow-2733-v10-prompt2.json`（`schemaVersion: 10`、`completion.checklist: true`、根级平图、`interactive: true`、`completionSignal: "agent"`、executor `official/ora-space.opencode` + `magpie/group/dynamic`），创建并启动运行，轮询到 writer 节点 `pending` 且 `payload.deliverableChecklist.current` 出现（本机 30–38 s）。
4. `driver/s4-restart-confirm.mjs`：Desktop 已关闭 → 重新启动（launch A）→ 打开运行与节点会话，卡片 `data-status="unconfirmed"` 显示两项 → 再关闭、再启动（launch B）→ 点「确认清单」→ 卡片 `confirmed` 并显示确认时间 → 点「确认并完成」→ 轮询到节点与运行 `succeeded`。
5. SQLite 读回：`sqlite3 -readonly -json` 导出 `workflow_runs`、`workflow_node_runs`、`sessions`、`workflows`（`sqlite/`），并把 writer 节点 `payload` 展开为 `sqlite/final-run-node-runs.pretty.json`。

## 每步证据

| 步骤 | 证据 |
| --- | --- |
| 导入 v10 工作流（预览：3 节点、1 个 Agent） | `04-import-preview-v10-prompt-v2.png` |
| 真实 OpenCode 首轮声明后停靠：`current.revision=1`，items `reports/kept.md`、`reports/summary.md` 均 `mustChange=true`，`confirmation: null`，`observation.undecidablePaths=[]`，`completion.blockers=[turn_unconfirmed, agent_confirmation_pending]`，另有 `agentSignal`（模型也调用了 `ora_complete_workflow_step`） | `10-final-parked-payload.json`、`logs/final-run-console.log`、`session/final-run-writer-session.jsonl`（含 `ora-workflow-checklist_ora_declare_workflow_checklist` 的 tool_call） |
| 重启 Desktop 后卡片仍显示「待确认 · 第 1 次声明」及两项 | `11-final-restart-card-declared-unconfirmed.png`、`10-final-card-flow.json` |
| 点「确认清单」后卡片「已确认」+ 确认时间，节点仍 `pending`，出现「确认并完成」 | `12-final-card-confirmed.png`、`10-final-card-flow.json` |
| 点「确认并完成」后运行「成功」3/3，文件改动 2 | `13-final-after-confirm-and-complete-run-succeeded.png` |
| SQLite：最终运行 `run_status=2`（Succeeded），start/writer/output 均 `status=2`；writer payload `deliverableChecklist.confirmation = {revision 1, by "human", digest/items 与 current 一致}`；payload 无 `completion_forced` | `sqlite/workflow_runs.json`、`sqlite/workflow_node_runs.json`、`sqlite/final-run-node-runs.pretty.json` |
| 节点启动基线（占位内容） | `session/node-baseline-clean-run-s7-writer.json`（最终运行自己的基线文件在完成后被宿主清理；同为占位内容的 clean 运行 s7 的基线一并保留） |
| 应用日志 / 插件日志 | `logs/ora.log.2026-12-30`、`logs/opencode-plugin.log`、`logs/desktop-*.log` |

枚举：`WorkflowRunStatus`/`WorkflowNodeStatus` 中 `Pending=0, Running=1, Succeeded=2`（`crates/contracts/src/workflow_run.rs`）。

## 过程中发现（只记录，未修改产品代码）

1. **模型网关的敏感值占位符会干扰 attemptToken**（环境问题，非 Ora 代码缺陷，但影响真实 Agent 接入）。prompt v1（`workflow/workflow-2733-v10.json`）首跑时，模型经本机 `magpie` 网关（`http://127.0.0.1:3425`，对提示词里的敏感值做 `{{SECRET_x}}` 占位替换）看到 `<workflow_checklist>` 的 attemptToken 是占位符、`<workflow_completion>` 的是字面值，于是 5 次把 completion 的 token 传给 `ora_declare_workflow_checklist`，宿主每次正确返回 `unknown attempt token`；模型最终编辑文件后结束回合，节点以「清单未声明」停靠（`03-attempt1-prompt-v1-card-missing-after-restart.png`、`session/attempt1-prompt-v1-session.jsonl`）。prompt v2 只增加「attemptToken 必须逐字符原样复制 `<workflow_checklist>` 块里的值，即使形如 `{{...}}`」后一次成功。建议：宿主指令里说明 token 的形态并提醒不要与 completion token 混用；或考虑让清单工具与完成工具共用同一 attemptToken。
2. **导入预览通过但确认导入报「Ora 返回了无法识别的响应。」**：导入文档的 edge 缺少 `id` 时，`parseWorkflowImportFile` 预览正常，`confirmImport` 里 `normalizeWorkflowDocument` → `validateWorkflowDocument` 对 `edge.id.trim()` 抛 `TypeError: Cannot read properties of undefined (reading 'trim')`，被 `localizeContractError` 映射成通用的传输错误。补上 edge `id` 后正常。
3. **正确的拒绝（正向验证）**：在复用已被上一轮改写过的 `ws/` 时，新运行里模型把 `reports/kept.md` 写成与节点基线字节相同的内容，「确认并完成」被宿主以 `workflow_node_incomplete / checklist_item_unchanged (reports/kept.md)` 拒绝（`09-run-v2-complete-rejection-checklist-item-unchanged.json`、`session/node-baseline-run-v2-writer-10dfb5d4.json`）；恢复占位内容后的最终运行通过。
4. 原生 WebView 烟测里「等按钮停止移动再点击」确有必要：会话面板布局稳定前点击「确认并完成」可能落空（命令未发出）。

## 驱动脚本

`driver/`（Node 22+，经 CDP 驱动真实窗口，复用 #2711 的 `lib.mjs`，端口改为 1421）：`s1-install.mjs`、`s2-run.mjs`（环境变量 `WORKFLOW_FILE/WORKFLOW_NAME/RUN_NAME/TAG`）、`s2b-attempt1-card.mjs`、`s4-restart-confirm.mjs`（`RUN_NAME/TAG`）、`common.mjs`。
