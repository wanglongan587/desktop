# circus #2711 验收证据（parent #1159）

目录：`shots/` 截图（PNG）；`evidence/` SQLite 导出 JSON、观测日志、日志片段、工作流文件。
所有运行都在一次性数据目录（`ORA_DATA_DIR` / `ORA_DESKTOP_TEST_HOME`）与临时 git 工作区中完成。

## 版本

- 新版 Desktop：`ora-space/desktop` main `fa1c73c24`（含 desktop#1186 后端与 desktop#1184 前端），debug 构建，前端 `deno task --filter @ora/desktop dev`。
- Claude Code 插件：`official/ora-space.claude` 0.4.18（marketplace `https://github.com/ora-space/marketplace`，Windows target `ora-space.claude-v0.4.18-x86_64-pc-windows-msvc.orax`，sha256 校验通过），捆绑 `claude-agent-acp` 0.113.0 与 `claude` 2.1.331；本机系统 `claude` 2.1.357。
- 旧版 A：v0.10.1 源码（tag `v0.10.1` = `f93d6752a`，含 #1186 后端、不含 #1184 前端）的 debug 构建。
- 旧版 B：#1186 合并前的 main `2b3b88dc^` = `b3990edb9`（不支持 schemaVersion 10）的 debug 构建。

## 验收项 1：真实 Claude Code 端到端 —— 不可行（本机 Claude Code 凭据不可用）

走通的部分（`shots/01-import-preview-v10.png`、`shots/02-editor-checklist-switch.png`）：
插件安装成功、runtime `ready`、模型发现返回 15 个模型；v10 工作流（`evidence/workflow-2711-v10.json`）经界面「导入工作流」直接通过并发布（3 节点、1 个 Agent 节点）；编辑器显示「运行时交付物清单」开关与「启用会写入 schemaVersion 10」提示。

卡点：本机 Claude Code 对任何 prompt 都返回 `API Error: 403 Consumer is forbidden.`（系统 `claude -p` 与插件捆绑 CLI 均如此；default / deepseek-v4-pro 等模型、不同 cwd、进程 env 覆盖结果相同，`~/.claude/settings.json` 的 `env.ANTHROPIC_BASE_URL` 会重新生效）。
Ora 侧观察：适配器对 `session/prompt` 返回 `-32000 Authentication required`，Ora 把运行失败关闭为 `agent_authentication_required`（`evidence/a1-desktop-log-auth-failure.log`、`evidence/a1-claude-plugin-log-prompt-attempt.log`）。未把任何密钥写入文件。

## 停靠状态 fixture（供验收项 2）

因验收项 1 不可行，停靠状态改由仓库 `e2e/fake-agent`（经 PATH 上的 `deno.exe` shim 注册为 `official/ora-space.opencode`）在新版 Desktop 中产生：真实宿主 MCP 工具 `ora_declare_workflow_checklist` 接受声明（`accepted: true`，declarationId `14399f5e-…`），节点停靠为 `pending`，`payload.deliverableChecklist.current` revision 1、2 个 items、`confirmation: null`。
截图：`shots/b1-card-declared-unconfirmed.png`（卡片「交付物清单等待你的确认 / 确认清单 / 待确认 / 第 1 次声明 / reports/kept.md、reports/summary.md 必须变更」）。
SQLite：`evidence/sqlite-new-desktop-parked-run.json`、`evidence/sqlite-new-desktop-parked-writer.json`。

## 验收项 2：旧版 Desktop 失败关闭 —— 通过

### v0.10.1（`c1-v0101-*` … `c7-v0101-*`）
- 打开停靠副本：运行仍 `awaitingInput`，节点 `pending`；旧前端卡片只显示「智能体已标记完成，等待你的确认 / 继续当前步骤 / 确认并完成」，没有清单区块（`shots/c3-v0101-old-desktop-node-view.png`）。
- 点「确认并完成」→ 后端拒绝 `workflow_node_incomplete`，blockers：`turn_unconfirmed`、`checklist_confirmation_pending`、`checklist_item_unchanged`(reports/kept.md、reports/summary.md)、`agent_confirmation_pending`；卡片显示「上次完成被拒绝」及三条清单原因（`shots/c4-v0101-old-desktop-after-confirm-complete.png`）。直接调用 `complete_workflow_node`（含 `force: true`）同样被拒。
- 旧 UI 在该状态下不提供「强制完成」操作；API `force: true + confirmInitialTurn: true` 可强制完成并写入 `completion_forced` 审计（blockers 含 `checklist_confirmation_pending`），`confirmation` 仍为 `null`（`evidence/sqlite-v0101-after-force-api-run.json`、`shots/c7-v0101-old-desktop-after-force-api.png`）。
- 被拒前后 `payload` 逐字相同（`PAYLOAD UNCHANGED: true`，`evidence/c-old-desktop-complete.log`）。

### #1186 之前（`c1-pre1186-*` … `c10-pre1186-*`）
- 打开停靠副本即失败关闭：运行 `failed`，error `{"reason":"interrupted_by_restart"}`，writer 节点 `failed`（`shots/c8-pre1186-old-desktop-run-failed.png`）。
- `start_workflow_run` / `restart_workflow_run`（UI「从失败处继续」确认后）均返回 `workflow_run_graph_parse`：「node writer has unsupported agentConfig.schemaVersion 10; supported versions are 3 through 9」（`evidence/pre1186-graph-parse-errors.log`）。
- `payload.deliverableChecklist`（revision 1、confirmation null）原样保留（`evidence/sqlite-pre1186-old-desktop-run.json`）。
