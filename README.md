# DGX Compute Platform（DCP）

DCP 管理共享算力和模型服务。[SCS V0.3 已交付并收尾](https://github.com/ranzuozhou/dgx-compute-platform/issues/3#issuecomment-8147428688)。获准的 Windows 操作者曾通过受控回环转发，用两个独立逻辑客户端顺序调用同一 Nemotron 实例。LAG V0.3 已通过受控局域网 HTTPS 短对话验证。MSR 切换后，Local Agent（LA）按原配置完成一次真实合成短调用，详见[项目能力与限制](docs/PROJECT.md#能力域消费者视角)。

SCS [需求基线](plans/SCS-shared-compute-services/INTENT.md)、[方案与验收条件](plans/SCS-shared-compute-services/DESIGN.md)和[实施计划](plans/SCS-shared-compute-services/PLAN.md)保留原阶段记录。该次真实验证授权已结束。验证入口不管理 SSH、不部署、不启停服务。

**MSR #11 · 模型服务替代。** DCP 独立运行同版模型。[切换期验收](plans/MSR-model-service-replacement/ACCEPTANCE.md)保留当时的验证范围。旧推理容器和旧专属网络已退役，切换期的旧实例恢复条件已失效。

[MSR 部署与回退说明](deploy/README.md)记录切换期的独立运行条件和分阶段授权。Windows 使用 Node.js 22、Compose v2 和 Git sh，在工作树根运行 `node scripts/verify.mjs msr-offline`。该项仅作本地离线自查，未加入托管 CI，不能证明已切换或真实调用成功。

**DGB 工程底座已交付。** [PR #2](https://github.com/ranzuozhou/dgx-compute-platform/pull/2) 已合入 `main`（`63b79be8`），[Issue #1 已关闭并交接](https://github.com/ranzuozhou/dgx-compute-platform/issues/1#issuecomment-8143406126)。原有离线用例继续保留。

## 从工作树复验

在已核实的 Windows x64 工作树根打开 PowerShell，使用 Node.js 22 与 Git 2.x。只需内置模块。先核对分支、完整提交和差异。只有工作树与索引干净时，才把结果归于该提交。

```powershell
git status --short --branch --untracked-files=all
git rev-parse HEAD
node scripts/verify.mjs success
$LASTEXITCODE
node scripts/verify.mjs failure
$LASTEXITCODE
```

[验收入口](scripts/verify.mjs)的两个 DGB 用例每次只接受一个用例名，向标准输出写一行 JSON 报告，包含 DGB、模式、用例、实际 HEAD、当前 PROJECT 摘要、逐项结果和退出码。报告不落盘。按需由获准的执行者在树外保全原始输出。

| 用例 | 合成输入 | 预期结果 |
|---|---|---|
| `success` | 允许跟踪的文档路径 | 全部检查为真，`ok=true`，退出 0 |
| `failure` | 内存列表中额外混入 `lab/.env.local` | 仅 `fixture=false`，`ok=false`，退出 1 |

其他参数或无法完成核对时返回错误报告并退出 2。任何额外失败都须排查。故意失败只验证本地拒绝行为。两次调用均不写 Git、生成凭据文件或发出网络请求。

## 共享服务验证

同一入口支持以下两种 SCS 模式，均使用 Node.js 22 内置模块。每次只运行一个模式。将 JSON 报告与实际退出码一起核对，工作树有差异时不能据此签收提交。

| 命令 | 行为 |
|---|---|
| `node scripts/verify.mjs scs-offline` | 使用合成响应验证成功和拒绝路径。自测通过退出 0，无法正确判别则非零。不访问服务。 |
| `node scripts/verify.mjs scs-live` | 仅在授权的 Windows 本地环境运行。需先建立可信的本机回环转发，将该转发的本机端口传入当前进程的 `SCS_LOCAL_PORT`。未配置、协议不符、超时或任务不符时非零退出。 |

获准操作者先核对[项目委托](docs/PROJECT.md#授权依据)和[实例映射](plans/SCS-shared-compute-services/DESIGN.md#唯一模型与运行时)。仅在已有受控 SSH 身份、主机记录和回环访问策略均匹配时，创建专用的短时本地转发。确认本机监听归属本次 SSH 进程，禁止共享、外部监听、直连兜底或关闭主机密钥校验。不要在仓库中保存真实目标、端口值、账户、配置或认证材料。

真实检查按[消费契约](plans/SCS-shared-compute-services/DESIGN.md#最小消费契约)核对健康、模型清单和两个独立短任务。GET 限 15 秒，POST 限 60 秒，每份响应最多 256 KiB。每次推理只接受一个正常结束（`finish_reason=stop`）的答案，`usage.completion_tokens` 必须为 1 至 512 的整数，正文去除首尾空白后分别等于 `OK` 和 `5`。

缺少认证时停止并核实配置。客户端报告仅证明所见 HTTP 结果，物理实例一致性须另核转发归属及请求前后服务、挂载和模型证据。无论成功或失败，均须结束本次转发、确认监听释放并撤销本次端口变量。

## 局域网 API

[LAG 需求与变更](plans/LAG-lan-api-governance/INTENT.md)和[消费契约与回退步骤](plans/LAG-lan-api-governance/PLAN.md)说明指定客户端如何使用独立 Key。LAG 阶段仅验证一次拒绝未转发和一次获准短对话。入口未配置开机自启，未做现场恢复演练。

**SOT #17 · 流式输出与终态。** 现役网关保留显式参数 JSON，支持省略输出长度和思考开关的 SSE。按[消费契约](plans/LAG-lan-api-governance/PLAN.md#消费契约)区分完成、截断与失败。[现场限定验收](plans/LAG-lan-api-governance/PLAN.md#sot-现场验收)核实可见正文超过 128 token，保留开头两个换行的差异。[SAG #13 传输验收](plans/SAG-streaming-api-governance/ACCEPTANCE.md#ac05-现场结果与限制)保留原结论。AWI 应用接入另验。

在 Node.js 22.18 和 OpenSSL 可用的工作树根运行 `node --test --test-reporter=tap --test-concurrency=1 lag/offline.test.mjs lag/lan.test.mjs`。29 项合成测试只用临时资源和回环连接，不连接真实服务。

## 工程入口

- [项目定义](docs/PROJECT.md)记录当前范围和工程约束。[DGB 任务导航](plans/DGB-dgx-governance-bootstrap/PLAN.md)保留合并前的历史快照和 V0.1-RC1 原件复核方法。
- [工程宪法](docs/CONSTITUTION.md)为长期原则草案。[Agent 入口](AGENTS.md)定位固定 SPE、实际适用规则及文档核验方法。
- [忽略规则](.gitignore)排除本机配置、变体及常见凭据文件。[检出规则](.gitattributes)防止 PROJECT 在检出时发生换行转换。脚本只检查路径和指定工程文件，不能识别普通文件中误写的敏感内容。提交前仍须审读全部拟提交差异。
- [CI 配置](.github/workflows/dgb.yml)在 GitHub 托管的 Windows 作业上检查推至 `main` 的提交及以 `main` 为目标的 PR。必需检查运行脚本语法检查、两种 DGB 离线用例、SCS 离线自测和 LAG 合成测试，不运行真实模式。可查阅[历史失败阻断与修复记录](plans/DGB-dgx-governance-bootstrap/PLAN.md#范围与交接)，当前提交的实效须单独核实。

Main 维护任务与交接，Implementation 随变更同步入口、配置和验证方法。正式证据按[任务中的 Local EAC 读回步骤](plans/DGB-dgx-governance-bootstrap/PLAN.md#local-eac-读回)保存在工作树外。
