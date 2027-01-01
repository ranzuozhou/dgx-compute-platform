# DCP 工程执行入口

先读[工程宪法草案](docs/CONSTITUTION.md)和[项目定义](docs/PROJECT.md)。从 [README 工程入口](README.md#工程入口)查文档和工具，从[当前建设](docs/PROJECT.md#2-本阶段纳入的需求)进入原任务，核对需求、方案、验收和实际状态。按 [Local EAC 接续](#local-eac-接续)定位证据，按[固定 SPE 导航](#固定-spe-导航)选择规则、Skill 和检查器，结合原请求和已有证据判断范围。

由 Main 按 Work ID 派工，Dot 协调和回读。实施只在指定的隔离工作树内进行。启动和接续时分别查明工作树根、公共 Git 目录、分支、完整 HEAD、全部差异及操作授权。裸仓父目录只用于定位。

**临时指令**　一次性安排留在原任务。原入口不足且确需首读提醒时，只在适用层级写明对象、范围、依据和期限或退出条件。接续时复核原依据，变更时同步原任务。到期、撤回、取消或越界即停相关动作。依据缺失或冲突时暂停相关动作，保留指引并标明待核。收尾时确认条件已结束、原依据和证据可取回且无在途依赖，才移除失效指令或改为历史指针。否则保留有效限制，标明已停动作。关单本身不足以撤销限制。

## 固定 SPE 导航

本节是 DCP 唯一的能力采用清单。按下表区分定向采用条款和继续沿用的固定范围。按 Work ID 和合并版向 Main 取回对应候选的验证结果、独立审验与 Owner 接受记录。从本机受控交接取得各固定检出，逐一核对来源、完整提交、索引、工作树、未跟踪及忽略项，版本或来源不符时暂停依赖动作。只读框架，实例和运行产物留在目标侧。

**定向采用范围**　[DPA #15](https://github.com/ranzuozhou/dgx-compute-platform/issues/15) 仅采用 [MJ-AgentLab/spe-framework v0.4.0](https://github.com/MJ-AgentLab/spe-framework/tree/6ceba3ec9ffdd81cbd6f0dee8901ee53d2bf59ae) `6ceba3ec9ffdd81cbd6f0dee8901ee53d2bf59ae` 的以下条款。表中“文档标准”指该版 `standards/documentation/README.md`。

| 能力 | 沿用依据与限制 | 定向条款与范围 |
|---|---|---|
| 项目采用（PAG） | DCP 自有固定导航，按 DGB、PBA、ERA 分项取证 | 首次接入。`EXECUTION_HANDBOOK.md` §2、文档标准 §4 的能力采用清单和 `supporting-library/skills/project-adoption/SKILL.md`。在本节逐项对照现行值、目标和证据。 |
| Agent 指令（AGD） | DGB 通用版文档规则及本项目手写限制 | 增量接入。按文档标准 §1 补齐五类入口和临时指令退出规则，保留局部限制和直接链接。 |
| 项目定义分层（PDS） | PBA 的双域与非目标、DGB 的阶段记录，交付状态见[建设历史](docs/PROJECT.md#建设历史) | 首次接入。按文档标准 §5 区分长期定义、当前建设和历史，保留原 Intake 和验收边界。 |

三项以 [PR #16](https://github.com/ranzuozhou/dgx-compute-platform/pull/16) 的[主线交付版](https://github.com/ranzuozhou/dgx-compute-platform/commit/9e809ead317a8446e9912f5ca6a26a5a968518b1)和[主线检查](https://github.com/ranzuozhou/dgx-compute-platform/actions/runs/52893431757)为验证依据。按 DPA #15 取回同版独审、独验与逐项接受记录。仅在 Owner 明确接受、登记合入且从主线 AGENTS 和 PROJECT 独立复读通过后，相应条款才生效。未验、失败或临时试用不替换旧值，受损项标明不可用，按授权恢复。PPG、EAF、BLD、ARG 暂缓，本次不涉及 Release 或重新初始化。原保护和在途任务约定不变。

**DCP 自有机制（等效复用）**　沿用 [Windows 单一验收入口](README.md#从工作树复验)和 PROJECT 双摘要校验。[脚本](scripts/verify.mjs)与 [CI](.github/workflows/dgb.yml) 仅同步同一份文件的 SHA-256，不改变检查逻辑。历史依据见 [DGB · PR #2](https://github.com/ranzuozhou/dgx-compute-platform/pull/2) 和 [SAG · PR #14](https://github.com/ranzuozhou/dgx-compute-platform/pull/14)，DPA #15 的验证结果见上方主线检查，后续修订按对应任务和准确提交取回。

**项目本地配置（LCG）· 限定接受**　[DPA-02 #21](https://github.com/ranzuozhou/dgx-compute-platform/issues/21) 首次接入。Owner 仅接受 MJ-AgentLab/spe-framework v0.5.0 `7201d0f38d2eacc6b3a21d1f2a051ab8ec7a729b` 的[项目本地配置](https://github.com/MJ-AgentLab/spe-framework/blob/7201d0f38d2eacc6b3a21d1f2a051ab8ec7a729b/standards/documentation/local-assets.md#项目本地配置)、[本地配置与 Git](https://github.com/MJ-AgentLab/spe-framework/blob/7201d0f38d2eacc6b3a21d1f2a051ab8ec7a729b/standards/execution/secrets-management.md#本地配置与-git)及 [project-adoption](https://github.com/MJ-AgentLab/spe-framework/blob/7201d0f38d2eacc6b3a21d1f2a051ab8ec7a729b/supporting-library/skills/project-adoption/SKILL.md) 中的配置复核步骤。从 [PROJECT 配置导航](docs/PROJECT.md#项目本地配置)核对使用方和来源。位置、消费者或权限变化时重核受影响项。

上述三项以 [PR #22](https://github.com/ranzuozhou/dgx-compute-platform/pull/22) 的[主线交付版](https://github.com/ranzuozhou/dgx-compute-platform/commit/e0c7051c960bf1c5a5e9652b65d17120db84728a)和[主线检查](https://github.com/ranzuozhou/dgx-compute-platform/actions/runs/53158246958)为验证依据。按 #21 和准确提交取回同版独审、独验及 Owner 接受记录。本登记合入且从主线 AGENTS 和 PROJECT 独立复读通过后，LCG 条款才在上述范围内优先。此前仍按通用版和项目原约定执行。失败或缺证时保留原规则与绑定，受损项停用并按授权恢复。PAG、AGD、PDS 及 Local EAC 的固定范围不变。

**项目边界与需求接收（PBG）**　仅下列条目采用 [MJ-AgentLab/spe-framework 源码](https://github.com/MJ-AgentLab/spe-framework/tree/94285c3151506db0b81b4d7cf16eb0b5e9f41f11) `94285c3151506db0b81b4d7cf16eb0b5e9f41f11`。路径相对该提交的检出根。审验与接受按 [PBA #8](https://github.com/ranzuozhou/dgx-compute-platform/pull/8) 合并版 `248c4ac6` 取回。

| 入口 | 适用条目 |
|---|---|
| 存量 PROJECT | `EXECUTION_HANDBOOK.md` §2 存量接续、`standards/documentation/README.md` §5 和 `supporting-library/templates/PROJECT.md` 中的责任域、能力域及非目标。按 `supporting-library/skills/bootstrap-project/SKILL.md` 的旧稿规则手工补缺，保留工程选择和历史，不用 `--resume` 重算。 |
| Intake | `EXECUTION_HANDBOOK.md` §3 的 Intake 步骤、`supporting-library/skills/intake-requirement/SKILL.md`、`standards/requirements/README.md` §2–3，按需使用 `supporting-library/templates/INTAKE.md`。 |

下表的 `execute-task`、执行标准、文档维护等入口即使通过相对链接指向旧版 Intake 或 PROJECT 规则，也按上表从 PBG 检出读取对应条目。完成范围判断后回到通用版执行。Local EAC 按[专用入口](#local-eac-接续)取用。已生效的 PAG、AGD、PDS 仅在上表所列范围内优先，其余依赖均按通用版读取，包括 INTENT、DESIGN、PLAN 和授权规则。

接收请求时对照[责任域](docs/PROJECT.md#责任域治理者视角)与[能力域](docs/PROJECT.md#能力域消费者视角)。已有能力写明复用依据和差异。扩展能力列出现状、理由、依赖与验收变化，项目边界改变时交 Owner 审定。交叉、重复或越界时指出责任方与可复用结果。结论记回原任务，区分已验与计划，只暂停依赖未决取舍或授权的动作。职责归属不授予操作权限。

**通用版**　下表路径相对 `$speRoot`，固定 [MJ-AgentLab/spe-framework](https://github.com/MJ-AgentLab/spe-framework/tree/39d57f2f809dd75e05363a278208bfea5feb7cdc) 提交 `39d57f2f809dd75e05363a278208bfea5feb7cdc`。审验与接受按 [DGB #2](https://github.com/ranzuozhou/dgx-compute-platform/pull/2) 合并版 `63b79be8` 取回。

| 工作 | 规则、Skill 和工具 |
|---|---|
| 新项目接续 | `EXECUTION_HANDBOOK.md` §1、§3 和 `supporting-library/skills/bootstrap-project/SKILL.md` |
| 需求与实施 | 按 `standards/requirements/README.md` §1 查找依据，按上表完成 Intake，再按 `standards/execution/README.md`、`supporting-library/skills/execute-task/SKILL.md` 执行 |
| 文档和工作材料 | `standards/documentation/README.md`、`supporting-library/skills/maintain-docs/SKILL.md`，按需取用 `supporting-library/templates/` 下的 CONSTITUTION、PROJECT、INTENT、DESIGN、PLAN 模板 |
| Git 与平台协作 | `standards/version-control/README.md`、`standards/version-control/workspace-policy.md`、`standards/collaboration/README.md`、`supporting-library/examples/git-workspace/rulesets.md` |
| 本地配置、脚本与证据 | `standards/documentation/local-assets.md`。当前 EAC 规则与工具见[Local EAC 接续](#local-eac-接续)。 |
| 资源与凭据 | `standards/execution/secrets-management.md`，项目唯一依据见 [SMG](docs/PROJECT.md#授权依据) 和 [RRG](docs/PROJECT.md#远程资源登记) |
| 审验与交接 | `standards/quality/README.md`、`supporting-library/skills/verify-delivery/SKILL.md` |

在目标工作树根用 Node.js 22 复核文档引用。另按上表打开固定检出中的依赖，独立核对语义和正本唯一性。链接检查会跳过 HTTP(S)，不能核实外部资源。

```powershell
node (Join-Path $speRoot 'supporting-library/automation/check-docs.mjs') (Get-Location).Path README.md AGENTS.md
if ($LASTEXITCODE -ne 0) { throw '检查目标文档引用' }
```

## Local EAC 接续

仅 EAC 定向采用 [MJ-AgentLab/spe-framework](https://github.com/MJ-AgentLab/spe-framework/tree/621af3c851c31c110b03febd5b278cce52591348) 固定提交 `621af3c851c31c110b03febd5b278cce52591348` 的 `standards/documentation/engineering-assets.md` 和 `supporting-library/automation/eac.mjs`。审验与接受按 [ERA #6](https://github.com/ranzuozhou/dgx-compute-platform/pull/6) 合并版 `fcca85fe` 取回。从受控交接取得该检出，核对来源、完整提交和清洁状态。历史批次沿用原固定版本。

从 [PROJECT 的工程资产中心](docs/PROJECT.md#工程资产中心eac) 核对绑定别名，向 Main 取回该别名的执行索引。按用途和批次定位工作输出、证据、制品或按需备份，实际访问另核权限。以 `DCP-LOCAL` 和索引中的 `decisionRef` 定位根外唯一受控记录，按独立交接摘要核对当前有效版本。DGB 和 [SCS 的既往授权](docs/PROJECT.md#授权依据)仅覆盖各自原范围，不能据此推定根级接受。

每次新写前分别核实实际根和父目录身份、边界、有效读写主体、父级删除与替换能力、责任和用途。仍在同一有效决定范围内时直接引用，跨工作、批次或会话不重问。风险消除走普通核定，条件变化只重核受影响部分。依据不明或决定失效先停写补证。另核平台限制、操作委托、材料与来源许可、配额和峰值。根本身越权、平台禁止或容量不足时不得写入。

## SCS 既有服务验证边界

涉及共享推理时，先核对[交付结果与限制](docs/PROJECT.md#2-本阶段纳入的需求)，再查 SCS 的[需求基线](plans/SCS-shared-compute-services/INTENT.md)、[方案与验收条件](plans/SCS-shared-compute-services/DESIGN.md)和[实施计划](plans/SCS-shared-compute-services/PLAN.md)。

[Issue #3 已收尾](https://github.com/ranzuozhou/dgx-compute-platform/issues/3#issuecomment-8147428688)，服务访问、转发与真实验证委托已失效。下列分工和限制仅供追溯。后续任务按自身 Work ID 和具名授权执行。

- [Issue #3](https://github.com/ranzuozhou/dgx-compute-platform/issues/3) 对应 `feature/3-shared-compute-services`，基线为 `main` 的 `63b79be8`。用 `Refs: #3` 关联，避免自动关单。DGB 的 [PR #2](https://github.com/ranzuozhou/dgx-compute-platform/pull/2) 已合并，[Issue #1](https://github.com/ranzuozhou/dgx-compute-platform/issues/1#issuecomment-8143406126) 已关闭。[DGB 任务导航](plans/DGB-dgx-governance-bootstrap/PLAN.md)保留合并前记录。
- Owner 当时审定的 V0.3 仅按[授权依据](docs/PROJECT.md#授权依据)验证现有 Nemotron 共享服务。保留原实例、文件与挂载，不部署、不安装或下载、不迁移或复制权重、不启停、不清理、不公开推送、不启动或修改 LA。
- 当时仅 Main 与 Validation 可按分工使用具名只读访问和短时回环转发。先核对版本、主机、账户、负载与映射。一次顺序核对内容完整性，独立方复核清单和现场版本，避免重复读取大文件。发现漂移、存在负载冲突或权限不足即停。每次关闭自己的转发并确认释放。

## LAG 局域网入口

从[需求与版本](plans/LAG-lan-api-governance/INTENT.md)核实适用范围，按[验收与回退](plans/LAG-lan-api-governance/PLAN.md)区分合成结果与现场结果。CI 只运行合成测试。现场验证记录不授权再次调用、重启、签发或接入应用。

## 验收与交接

- [Windows 验收入口](README.md#从工作树复验)与 CI 中的验收用例仅使用离线合成数据。GitHub 托管检查、PR、规则核对及 Local EAC 操作按各自委托和权限执行。Main 协调平台操作并受控交接证据索引。
- 在每棵工作树分别用 `git check-ignore -v --no-index` 核对项目排除来源。先查索引和 HEAD 中的路径，再检查全部拟提交差异和身份归属。不得读取或输出秘密。发现疑似敏感项即停止相关提交与传播，保留现场交 Owner 处理，不自动清索引或改写历史。
- 不把私人路径、账户、凭据、受控回执、日志或正式证据写入 Git。首次公开的审查和许可仅覆盖当时的准确候选。后续变更逐版复核去标识结果，平台写入、保护变更、合并与关单分别核对授权。
- 实施者交回完整提交、实际输入、退出码、结果和未测项。Review 与 Validation 独立签回同一候选。Main 复核，Owner 决定接受。
