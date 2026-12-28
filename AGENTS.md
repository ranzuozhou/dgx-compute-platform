# DCP 工程执行入口

先读[工程宪法草案](docs/CONSTITUTION.md)和[项目定义](docs/PROJECT.md)，再核对 SCS 的[需求基线](plans/SCS-shared-compute-services/INTENT.md)、[方案与验收条件](plans/SCS-shared-compute-services/DESIGN.md)和[实施计划](plans/SCS-shared-compute-services/PLAN.md)。由 Main 按 Work ID 派工，Dot 协调和回读。实施只在指定的隔离工作树内进行。启动和接续时分别查明工作树根、公共 Git 目录、分支、完整 HEAD、全部差异及操作授权。裸仓父目录只用于定位。

## 固定 SPE 导航

从本机受控交接记录取得 SPE 检出根 `$speRoot`，核对 [MJ-AgentLab/spe-framework](https://github.com/MJ-AgentLab/spe-framework/tree/39d57f2f809dd75e05363a278208bfea5feb7cdc) 与完整提交 `39d57f2f809dd75e05363a278208bfea5feb7cdc`。检查索引、工作树、未跟踪及忽略项。下表路径相对该固定根，版本或来源不符时暂停依赖动作。只读框架，实例和运行产物留在目标侧。

| 工作 | 规则、Skill 和工具 |
|---|---|
| 新项目接续 | `EXECUTION_HANDBOOK.md` §1、§3 和 `supporting-library/skills/bootstrap-project/SKILL.md` |
| 需求与实施 | `standards/requirements/README.md`、`standards/execution/README.md`、`supporting-library/skills/intake-requirement/SKILL.md`、`supporting-library/skills/execute-task/SKILL.md` |
| 文档和工作材料 | `standards/documentation/README.md`、`supporting-library/skills/maintain-docs/SKILL.md`，按需取用 `supporting-library/templates/` 下的 CONSTITUTION、PROJECT、INTENT、DESIGN、PLAN 模板 |
| Git 与平台协作 | `standards/version-control/README.md`、`standards/version-control/workspace-policy.md`、`standards/collaboration/README.md`、`supporting-library/examples/git-workspace/rulesets.md` |
| 本地配置、脚本与证据 | `standards/documentation/local-assets.md`、`standards/documentation/engineering-assets.md`、`supporting-library/automation/eac.mjs` |
| 资源与凭据 | `standards/execution/secrets-management.md`，项目唯一依据见 [SMG](docs/PROJECT.md#授权依据) 和 [RRG](docs/PROJECT.md#远程资源登记) |
| 审验与交接 | `standards/quality/README.md`、`supporting-library/skills/verify-delivery/SKILL.md` |

在目标工作树根用 Node.js 22 复核文档引用。另按上表打开固定检出中的依赖，独立核对语义和正本唯一性。链接检查会跳过 HTTP(S)，不能核实外部资源。

```powershell
node (Join-Path $speRoot 'supporting-library/automation/check-docs.mjs') (Get-Location).Path README.md AGENTS.md
if ($LASTEXITCODE -ne 0) { throw '检查目标文档引用' }
```

## SCS 阶段二操作边界

- [Issue #3](https://github.com/ranzuozhou/dgx-compute-platform/issues/3) 对应 `feature/3-shared-compute-services`，基线为 `main` 的 `63b79be8`。用 `Refs: #3` 关联，避免自动关单。DGB 的 [PR #2](https://github.com/ranzuozhou/dgx-compute-platform/pull/2) 已合并，[Issue #1](https://github.com/ranzuozhou/dgx-compute-platform/issues/1#issuecomment-8143406126) 已关闭。[DGB 任务导航](plans/DGB-dgx-governance-bootstrap/PLAN.md)保留合并前记录。
- Owner 已选择接管现有 Nemotron 共享服务，按逻辑文件树登记目录和挂载，不迁移现有文件。保留 V0.2 审定记录。当前仅准备 V0.3 送审稿，修订方案与验收条件待审，阶段三未获批准。不得新增部署、停机、获取 Qwen 权重、公开推送或启动 LA。
- Main 的单次只读盘点授权已用完。本轮不查找或读取连接配置，不连接 DGX。阶段三及任何后续 DGX 操作均须另核授权，见 [SMG](docs/PROJECT.md#授权依据)。Docker 的 `healthy` 仅为盘点时的容器状态，真实 HTTP、转发和恢复仍待验证。
- [Windows 验收入口](README.md#从工作树复验)与 CI 中的验收用例仅使用离线合成数据。GitHub 托管检查、PR、规则核对及 Local EAC 操作按各自委托和权限执行。Main 协调平台操作并受控交接证据索引。
- 在每棵工作树分别用 `git check-ignore -v --no-index` 核对项目排除来源。先查索引和 HEAD 中的路径，再检查全部拟提交差异和身份归属。不得读取或输出秘密。发现疑似敏感项即停止相关提交与传播，保留现场交 Owner 处理，不自动清索引或改写历史。
- 不把私人路径、账户、凭据、受控回执、日志或正式证据写入 Git。首次公开的审查和许可仅覆盖当时的准确候选。后续变更逐版复核去标识结果，平台写入、保护变更、合并与关单分别核对授权。
- 实施者交回完整提交、实际输入、退出码、结果和未测项。Review 与 Validation 独立签回同一候选。Main 复核，Owner 决定接受。
