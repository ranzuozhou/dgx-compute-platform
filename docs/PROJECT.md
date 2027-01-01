# DGX Compute Platform（DCP）· 项目定义

**定义基线 V0.1-RC1（2026-12-28）**　Owner 已接受 0.01 定义原件，见[接受基线与复核方法](../plans/DGB-dgx-governance-bootstrap/PLAN.md#接受基线)。第 1 节的旧项目查证记录属于定义阶段。

| 项目属性 | 定义 |
|---|---|
| 项目与归属 | 个人项目 DGX Compute Platform，标识 DCP，目录与仓库短名 `dgx-compute-platform`。Owner 负责项目决策、授权和最终接受。 |
| 项目描述 | DCP 是在 Windows 上管理 DGX Spark 共享算力的工程仓库，仓库本身不作为独立应用部署或启动。多个应用通过约定的 HTTP API 使用同一模型服务，减少重复部署和应用耦合。 |
| 建设范围 | [当前建设](#2-本阶段纳入的需求)与[建设历史](#建设历史)分列。工程规则的现行版本与目标见[能力采用清单](../AGENTS.md#固定-spe-导航)。 |
| 初始定义来源 | [MJ-AgentLab/spe-framework](https://github.com/MJ-AgentLab/spe-framework/tree/39d57f2f809dd75e05363a278208bfea5feb7cdc) 固定合并提交 `39d57f2f809dd75e05363a278208bfea5feb7cdc`。采用该版 `EXECUTION_HANDBOOK.md` §1、§3、`supporting-library/skills/bootstrap-project/SKILL.md` 与 `supporting-library/templates/PROJECT.md`。 |
| 需求依据 | 2026-12-28 Owner 的 DCP/DGB 定义委托、`DGB-DESIGN-V0.1.md` 与 `DGB-PLAN-V0.1.md`。两份外部工作稿的原始字节摘要见同批定义回执。沿用已确认选择，工作稿本身不授予实施权限。 |

## 1. 项目目的与范围

### 责任域（治理者视角）

DCP 统一管理共享 DGX 算力、模型、运行时和服务版本。平台维护调用契约、访问限制和运维规范，核实服务身份与运行依赖，保留可追溯的变更、验证和[恢复依据](../plans/SCS-shared-compute-services/DESIGN.md#恢复路径)。Owner 决定服务范围及操作授权。消费者按约使用服务，自行负责应用业务逻辑和集成。调用资格不授予主机或服务管理权限。

### 能力域（消费者视角）

| 能力与状态 | 消费者与使用场景 | 条件和限制 |
|---|---|---|
| 共享推理 · 已验证 | 获准的 Windows 操作者经受控回环转发，用两个独立逻辑客户端顺序访问同一 Nemotron 实例，检查健康、列出模型并完成非流式短对话。模型标识为 `nemotron-3-super`。 | 仅覆盖[收尾记录](https://github.com/ranzuozhou/dgx-compute-platform/issues/3#issuecomment-8147428688)所列版本、个人本地用途和[最小消费契约](../plans/SCS-shared-compute-services/DESIGN.md#最小消费契约)。转发失败即停，不回退直连。结果不保证当前可用性、并发容量或时延，未验流式输出和工具调用。 |
| 局域网 API · 限定验证 | 指定客户端通过可信 HTTPS 和独立 Key 访问同一模型。按[消费契约](../plans/LAG-lan-api-governance/PLAN.md#消费契约)可选非流式 JSON 或 SSE 文本增量。已验证无效 Key 被拒且未转发。 | [SOT 现场限定验收](../plans/LAG-lan-api-governance/PLAN.md#sot-现场验收)核实显式 JSON 兼容与缺省参数 SSE 正常完成，可见正文超过 128 token，原样复述有差异。未配置开机自启，已核可回退性，未演练现场恢复。 |
| 应用接入 · 限定验证 | Local Agent（LA，Windows x86-64）按原配置在[模型服务切换后](../plans/MSR-model-service-replacement/ACCEPTANCE.md)及[SAG 网关切换前后](../plans/SAG-streaming-api-governance/ACCEPTANCE.md#ac05-现场结果与限制)各完成一次非流式短对话。 | 未验收 AWI 接入、完整应用功能、性能或并发能力。共享推理的两个逻辑客户端仅用于历史验证。 |

新增消费者先核对使用条件和授权，再按约复用同一服务。DCP 不开发 LA，不修改其设计、代码或配置。模型扩展或微调按实际需求另行评估。

### 旧项目与非目标

DCP 采用新项目启动路径。初始化纳入 DGB 范围，不另立初始化 Work ID。旧仓改造方案 DGA、DGE 由本安排取代。旧 DGX-MLOps（`dgx-mlops`）保留旧仓、工作树、分支、历史和本地文件，仅供按需只读查证。不继承 Git 历史，不搬运整仓、凭据或配置。现存服务和权重按下述 MSR 分阶段保护。

- DGB 仅按入口契约筛选最小离线用例。本次按旧 `develop` 固定提交核对了离线模拟、健康检查、GPU 与推理运维资料的路径，来源见定义回执。SCS 按需评估 GPU、容器、模型、推理、健康检查与故障处理经验。采用前核对原版本、依赖和适用性并复验。历史通过不能证明当前可用。
- 不沿用旧自建 SDD/BDD/TDD、Claude Code 流程、复杂 CI、双推或 MJ-Agent Provider Bridge。DGB 不做旧项目恢复演练。SCS 当时只接管既有服务。替换后须验收新服务并确认 LA 替代链路，旧仓处置与实际服务退役仍须分别取得具名决定。
- DGB 不登录、探测、部署、重启或变更 DGX，不做 SSH、网络安全或真实 GPU 测试。不下载权重、微调、建设推理服务、自建镜像或镜像仓库，不预建复杂监控、认证或调度系统。

## 2. 本阶段纳入的需求

### 当前建设

**[DPA-02 #21 · 工程能力增量采用](https://github.com/ranzuozhou/dgx-compute-platform/issues/21)。** 补齐[项目本地配置](#项目本地配置)的无值指引，按[固定 SPE 导航](../AGENTS.md#固定-spe-导航)核对适用范围和生效条件。保留原有保护、历史证据及运行边界，不授予服务访问、调用或运维权限。

### 建设历史

**[SOT #17 · 流式输出与终态修正](https://github.com/ranzuozhou/dgx-compute-platform/issues/17#issuecomment-8246183619) 已限定验收并收尾。** [PR #19](https://github.com/ranzuozhou/dgx-compute-platform/pull/19) 更新网关，[PR #20](https://github.com/ranzuozhou/dgx-compute-platform/pull/20) 同步契约。Owner 接受的 [AC06 现场结果](../plans/LAG-lan-api-governance/PLAN.md#sot-现场验收)保留两个前导换行的差异。未验范围见原记录，既往调用额度已用完。

**[DPA #15 · 算力平台工程能力采用](https://github.com/ranzuozhou/dgx-compute-platform/issues/15#issuecomment-8244124067) 已接受并收尾。** [PR #16](https://github.com/ranzuozhou/dgx-compute-platform/pull/16) 完成入口与项目定义分层，[PR #18](https://github.com/ranzuozhou/dgx-compute-platform/pull/18) 登记生效范围。PAG、AGD、PDS 的限定条款见[唯一能力清单](../AGENTS.md#固定-spe-导航)。

**[SAG #13 · 流式 API 支持](https://github.com/ranzuozhou/dgx-compute-platform/issues/13) 已交付并收尾。** [PR #14](https://github.com/ranzuozhou/dgx-compute-platform/pull/14) 已合入 `main`（`981adaef50c35a7c42beb0339603a77cd7944f67`）。AC06、AC07 已完成，交付经独立复验和 Owner 接受。[实施计划](../plans/SAG-streaming-api-governance/PLAN.md)和[验收清单](../plans/SAG-streaming-api-governance/ACCEPTANCE.md)中的进度仅反映合并前状态。

[V0.2 设计](../plans/SAG-streaming-api-governance/DESIGN.md)扩展既有局域网 API。现场已核实现役链路独立于 LMR 剩余资产，仅更新网关，保持模型、推理实例、TLS 与授权不变。Owner 接受 [AC05 的传输结果与限制](../plans/SAG-streaming-api-governance/ACCEPTANCE.md#ac05-现场结果与限制)。非流式兼容回归通过，真实 SSE 仅验收传输，未验证答案全文相等性。未验收 AWI 端到端接入，未据此判定 LMR 收尾。该结果不授予应用调用权限。

**[MSR · 模型服务替代](https://github.com/ranzuozhou/dgx-compute-platform/issues/11)（切换期记录）。** Owner 于 2026-12-30 14:50:15（UTC+8）审定 V0.2 [方案](../plans/MSR-model-service-replacement/DESIGN.md)、[计划](../plans/MSR-model-service-replacement/PLAN.md)与[验收清单](../plans/MSR-model-service-replacement/ACCEPTANCE.md)。旧推理容器和旧专属网络后续已退役，以下恢复条件与进度仅反映切换当时的状态。

- AC01–04 已通过。按[DCP 部署与恢复定义](../deploy/README.md)先停旧，再同盘重定位完整模型目录并启动唯一新实例。沿用 SCS 同版制品及 LAG 消费契约，新实例运行不依赖旧工程根。切换时保留了旧容器、网络、配置和原路径恢复条件，未演练恢复。
- AC05 限定通过。Validation 沿 LA 原配置经当时的 LAG 入口完成一次非敏感短对话，并核实由新实例处理。DCP 按授权另核健康与模型列表。当时 AC06–08 尚未完成。
- 当时约定 AC04–06 通过且 Owner 接受后，按具名清单另批退役。保留正式镜像、完整模型、独立解析器和网关。旧项目仓库、会话及附属资源处置另议。

[PBA · PR #8](https://github.com/ranzuozhou/dgx-compute-platform/pull/8) 已按[固定 SPE 导航](../AGENTS.md#固定-spe-导航)补齐责任域和能力域。LAG 阶段复用当时的 SCS 共享实例，增加受限 HTTPS 访问、按请求授权和最小调用记录。见[验收条件与结果](../plans/LAG-lan-api-governance/PLAN.md)。应用接入另行授权。

#### 历史工作与交付边界

| Work ID | 交付责任 | 交付边界 |
|---|---|---|
| **DGB** | 建立可追溯、可独立复验的工程底座。以首个真实工程任务验证项目治理、文档、受控入口与证据保全。 | DGX 仅作被动登记。Windows 入口用合成数据离线验证。向 SCS 交接可取回的工程基线、技术来源和未测条件。 |
| **SCS**（Shared Compute Services） | 由 DCP 接管现有 Nemotron 共享服务的运行管理，明确模型、运行时、版本与 HTTP 契约。 | 保持现有实例运行，不新增部署、不停机。原 Qwen 取件安排已撤销。真实验证另核授权。 |

**LA 边界。** DGB、SCS 阶段的暂停决定和既往验证结果不授予 MSR 调用权限。MSR 当时的调用按单独授权执行，后续访问另核权限。

**SCS 已交付节点（历史）**

SCS 沿用 DGB（DGX Governance Bootstrap）交付的工程治理。Owner 已审定的 V0.2 方案、计划和 SCS-AC01–07 保留为历史基线。Owner 于 2026-12-28 17:55:52（UTC+8）审定 V0.3 和修订后的 AC01–07，批准验证既有实例。

[PR #4](https://github.com/ranzuozhou/dgx-compute-platform/pull/4) 已合入 `main`（`3a6202c64121fb60dd9a3c84ff635b9cd5a6f025`），[Issue #3 已关闭并交接](https://github.com/ranzuozhou/dgx-compute-platform/issues/3#issuecomment-8147428688)。AC01–06 已签收，AC07 已批准交接和复盘。AC05 保留限制，短请求窗口内未确证非零 GPU 采样，未验证独立配置副本，未演练重启或恢复。

原[需求基线](../plans/SCS-shared-compute-services/INTENT.md)、[验收条件](../plans/SCS-shared-compute-services/DESIGN.md#验收清单)和[实施计划](../plans/SCS-shared-compute-services/PLAN.md)保留当时的阶段记录。Owner 选择复用现有服务，按逻辑文件树登记原目录和挂载，不迁移文件。AC01 回执已独立复核，Owner 确认个人本地消费范围，许可依据见[阶段二放行依据](../plans/SCS-shared-compute-services/PLAN.md#阶段二放行依据)。该范围不含模型分发或对外开放服务。

**DGB 已交付节点（历史）**

DGB 工程底座已交付，[PR #2](https://github.com/ranzuozhou/dgx-compute-platform/pull/2) 已合入 `main`，[Issue #1 已关闭并交接](https://github.com/ranzuozhou/dgx-compute-platform/issues/1#issuecomment-8143406126)。

| 节点 | 必交结果与判断依据 |
|---|---|
| **0.01 项目定义** | Owner 已接受 V0.1-RC1 的准确全文、固定 SPE 版本、字节摘要与适用限制。原件保存在独立的历史提交中。 |
| **1.01 工作空间与关联** | 按有效授权核准新容器、仓库与工作树，在执行树内安放确认版。达到 `workspace-ready` 后核对 Codex 真实关联与自然启动记录，一致才记 `association-verified`。 |
| **2.01 能力核实与 2.02 工程初始化** | 由目标 Main 核实工具、身份、权限、平台条件与分工，接入唯一正本、最小 CI、有效保护、离线入口、被动登记和 Local EAC。缺证项保持未完成。 |
| **首个任务与收尾** | 使用真实 DGB Issue 和主 PR 检验交付流程。向 Owner 交付已回读的主线版本、独立审验回执、可取回的正式证据、SCS 输入及工作级复盘表。按 AC01–AC07 判断。 |

## 3. 工程条件与责任

### 工程环境与协作

Windows x86-64 是 Codex + Dot 工程控制端，也是 DGB 本地验收环境。DGX Spark（Linux ARM64）是 SCS 的目标服务端。Main 盘点时，Docker 报告现有 Nemotron 容器为 `healthy`。HTTP、转发和可恢复性分项留证。Docker 状态不能代替真实请求。两端通过 HTTP 契约隔离，当前无跨架构镜像构建要求。

| 责任方 | 职责与独立性 |
|---|---|
| Owner | 决定范围、重大选型、风险和权限，接受准确版本，确认最终复盘与收尾。 |
| Dot | 协调工作、核实关联和角色权限、回读交接与关键结果，汇总工作级复盘。 |
| Main / Implementation | Main 在目标项目统一调度、核实版本与证据并签收。Implementation 在获准工作树内实施、自查和修复。 |
| Review / Validation | 两者均不参与实施。Review 审查实际差异，Validation 从目标入口复验成品，对同一候选独立签回。Main、自查和 CI 均不能代签。 |

SCS 沿用 DGB 的上述分工。Dot 核实角色与实际权限，Main 按 Work ID 调度。通信许可、工具权限与业务委托分别核对。定义会话不承担实施角色。

### 版本控制与交付

采用 Git + GitHub 托管、裸仓库与关联工作树、完善治理（`hosting=github`、`workspace=bare`、`governance=full`）。[个人公开仓库](https://github.com/ranzuozhou/dgx-compute-platform)采用 GitHub Flow。裸仓库、主线工作树与任务工作树各自隔离。

**治理参数**　`{"hosting":"github","governance":"full","model":"github-flow","issues":"yes","pullRequests":"yes","ci":"yes","requiredChecks":"yes","mergeMethod":"merge"}`

**仓库策略**　`{"repository":"github.com/ranzuozhou/dgx-compute-platform","workspace":"dgx-compute-platform","targets":{"main":{"approvals":0,"checks":[{"context":"DGB static and offline","integration_id":15368,"event":"pull_request","workflow":".github/workflows/dgb.yml@28fcc90fa8393f8b24ab1b302b1fc256c725ee0b"}]}}}`

1. **主线与任务。** 只保留长期分支 `main`。从已核实的主线提交创建短期任务分支。DGB 使用 `feature/1-dgx-governance-bootstrap`，唯一主 PR 回到 `main`，合并方式为 Merge commit。紧急修复走 `fix/`。不设 `develop`、独立发布线或审查分支。
2. **首次公开。** 种子仅含获准的最小基线与必要入口。先独立审查准确候选的去标识结果，再由 Owner 单独确认目标、可见性、公开范围与准确提交。候选改变须重核。不能安全公开时保持未公开。种子例外不得用于后续直推。
3. **CI 与保护。** GitHub-hosted 执行最小静态和离线入口检查。以真实运行确定检查名、可信应用 ID、事件和工作流版本。必要时由获准种子触发首轮检查，再核实 PR 事件。核对实际套餐、权限、现有规则及叠加保护，经差异批准和写入授权后回读 `main` 的有效 Rulesets。强制 PR、严格同步、必需 CI、解决全部讨论，禁止删除与强推。个人模式平台必需人工批准数为 0，仍须同版独审、独验通过且无阻断意见。
4. **授权与交付。** 普通低风险工作可在立项时分别委托合并、关单，记录对象、环境、范围、接受条件和失效条件。缺任一委托则暂停对应动作，防止提前自动关单。目标、权限、风险、范围或保护变化时重核。推送、保护写入、发布和不可逆清理另核授权。合并前核实实际 head、base、受检提交与全部门禁，合并后独立回读主线、CI 和证据。
5. **交付限制。** 不接入 Gitee 双推、Harbor、自托管 Runner、自动部署或定时调度。GitHub Actions 不访问 DGX。平台能力不足、来源不明或保护未生效时保留阻塞，不降级必需检查。

`main` 已配置规则集 **Protect main**（ID `30683069`），必需检查为 `DGB static and offline`，来源为 GitHub App `15368`。上方策略按固定 SPE 的 `supporting-library/examples/git-workspace/rulesets.md` 登记。`workflow` 固定记录首次成功 PR 检查的文件路径与 Git blob，不随本文件的校验摘要更新。每次放行另核实际受检提交、工作流版本、检查来源和有效保护，见[历史运行与交付条件](../plans/DGB-dgx-governance-bootstrap/PLAN.md#范围与交接)。

### 正本与验收入口

固定版 SPE 是唯一通用工程规范。按[固定 SPE 导航](../AGENTS.md#固定-spe-导航)区分项目边界与 Intake、Local EAC 和其余规则的适用版本。沿用 `standards/documentation/README.md`、`standards/version-control/workspace-policy.md`、`standards/collaboration/README.md`、`standards/execution/secrets-management.md`、`standards/documentation/local-assets.md` 与 `standards/documentation/engineering-assets.md` 的既有裁剪范围。

- [README](../README.md) 与 [AGENTS](../AGENTS.md) 指向本文件和[工程宪法草案](CONSTITUTION.md)，分别维护阶段选择与长期原则。Agent 从 AGENTS 定位固定版规则和 Skill。实例、配置和证据留在目标侧。
- 简单任务记录在 Issue。复杂工作按 `plans/<Work-ID>-<slug>/` 维护唯一工作目录。DGB 经批准纳入 DESIGN、PLAN，按需引用 INTENT、SPEC 或 REPORT。[DGB 计划](../plans/DGB-dgx-governance-bootstrap/PLAN.md)关联实际 Issue 和 PR。Main 通过受控索引交接批次与回执。无材料不建空目录。
- Windows 工作树提供一个受控验收入口。DGB 仅接收离线合成用例，输出可复核报告与退出码。SCS 在[同一入口](../README.md#共享服务验证)分离离线自测和获准的真实检查。

### 项目本地配置

Owner 核准来源和用途，Main 按使用方交接无值引用。实际路径和配置值留在受控环境。宿主机工具、系统信任和共享证书由原责任方管理。凭据留在原受控来源，不读取、复制或记录秘密值及其摘要。

| 使用方 | 来源与验证边界 |
|---|---|
| Windows [离线验收](../README.md#从工作树复验) | 只用合成输入。网关测试使用临时测试证书，不依赖真实客户端资料。 |
| Windows [SCS 检查](../README.md#共享服务验证) | 真实模式只从当前进程读取 `SCS_LOCAL_PORT`，缺失或无效即停。原委托已失效，访问条件见[授权依据](#授权依据)。 |
| Windows [LAG 验收客户端](../plans/LAG-lan-api-governance/PLAN.md#消费契约) | 原客户端的树外受控目录保存项目连接参数与信任证书。SAG、SOT 验收曾复用，当前有效性及长期使用需求待核。保留原件和历史引用，再次使用前须核实来源、目标、证书有效性及当次授权。 |
| DGX 上的 [LAG 网关](../lag/serve.mjs)和 [vLLM 服务](../deploy/README.md) | 运行配置由服务端管理。网关从指定目录核对配置、证书和私有材料。[Compose 定义](../deploy/compose.yaml)用于 DGX 端部署，显式指定 `DCP_RUNTIME_DIR`，按部署说明复核挂载与权限。现场操作另核授权。 |

当前未建共享配置根。确需跨树复用时，先核实消费者和权限，优先沿用合格的已有来源。项目专属非敏感配置或 CA 公共证书需要新位置时，可单独核准项目容器内与主线工作树并列的 `_local-config/`。核实真实路径和链接，确保与工作树、Git 管理区、[EAC](#工程资产中心eac) 和待回收区互不包含。EAC 的绑定和风险接受不覆盖配置根。

逐树显式引用同一来源，核对 Git 忽略规则、索引和暂存范围。用合成材料从实际入口复核文件身份。缺少必需引用、路径不存在或材料无效时必须报错，不回退到其他副本或系统信任。冲突时保留原绑定并暂停依赖操作。迁移、改权和处置另核授权。

### 工程资产中心（EAC）

**存储位置**　Local，项目专属根 `DCP-LOCAL` 已绑定。

**EAC 位置参数**　`{"assetStorage":"local","rootAlias":"DCP-LOCAL","confirmed":true}`

**配置来源引用**　Owner 管理的 DCP 专属绑定记录。实际路径和权限配置仅留本机受控位置。Main 保管执行索引并向独立复验者受控交接。已封存批次及其覆盖版本见 [Local EAC 读回](../plans/DGB-dgx-governance-bootstrap/PLAN.md#local-eac-读回)。父目录权限优化留待后续迭代。

每次新写前核实项目边界、磁盘、根读写权限、父目录删除或替换风险、容量预算及余量。不得与 Git 管理区、工作树、待回收区或其他项目相互包含。条件不明或空间不足则暂停新写。

正式证据使用 `evidence/<environment>/<work-id>/<run-id>`，按需备份沿用 `backups/<environment>/<asset-type>/<asset-id>/<restore-point-id>`。临时日志留原批次，正式原件及大型产物不入 Git。批次索引记录根别名、清单相对路径、摘要和状态。按独立保存的回执读回，按预算和保留规则管理。DGB 不要求生成备份，不建远程 EAC、不做自动备份或自动删除。

### 远程资源登记

采用 RRG，被动登记一项 Linux 服务器资源。别名只用于文档识别。连接由 Owner 自行配置并判断可用性，DGB 不查找、读取、复用或测试连接配置。

| 资源别名 | 类型 | 环境 | 用途 | 负责方 | 必要参数清单（仅名称） | 配置正本引用 | 凭据说明引用 | 登记状态 |
|---|---|---|---|---|---|---|---|---|
| DGX | Linux 服务器 | Linux ARM64 | SCS 共享算力服务 | Owner | 地址或位置引用、端口或服务标识、连接方式说明 | Owner 本机受控连接说明 | [SMG 授权依据](#授权依据) | 已登记，Owner 已确认配置，初次只读盘点完成，后续按具名授权执行 |

### 授权依据

采用个人项目 SMG。下表保留截至 2026-12-28 的历史记录，表中“本轮”指 SCS。该次服务核查、回环转发和真实调用委托已随工作结束失效。后续操作按资源、主体、环境、动作和有效期另核委托。

| 资源与通道 | 主体、用途及最小范围 | 截至本版的依据与状态 |
|---|---|---|
| 定义材料 | 定义会话按固定 SPE 版本读取必要输入 | 0.01 已完成，无额外凭据依赖。 |
| Windows / Git / Codex | Dot 与 Main 核对项目关联及角色，Implementation 在指定工作树内提交 | 项目关联、隔离工作树和本地提交已核实。提交前仍核对身份归属、忽略规则与完整索引。 |
| GitHub / Git | Owner 管理仓库权限，Main 按委托办理平台操作 | DGB 已合并并关单。SCS 已登记 Issue #3，推送、保护变更、合并、关单逐项核准。 |
| GitHub Actions / job | GitHub 托管作业使用平台原生令牌，限定 `contents: read`，不保留检出凭据 | 已有真实 PR 检查记录。每版重核检查来源、事件及提交。 |
| Local EAC | Owner 管理绑定，Main 交接索引，独立方读回 | 已绑定，有指定批次封存和独立读回依据。新写另核范围、权限和容量。Owner 仅对本轮 SCS 接受父目录替换或删除风险，限本地脱敏材料，不改权限。 |
| 外部资源访问 | Owner 管理 Windows 原生 OpenSSH 身份、可信主机记录与目标引用。普通账户，严格校验，禁止提权。 | 2026-12-28 初次只读盘点委托已结束。本轮 Owner 另行授权 Main 核查和 Validation 独立复验 [DGX](#远程资源登记)，限低负载只读校验权重与恢复依赖、短时本机回环转发及个人本地 HTTP 验证。结束、撤回或范围变化即失效。 |

本机凭据、必要的 `.env`、变体及备份排除出 Git。仅使用无值引用和隔离合成数据，不索取或记录秘密值、片段、值摘要、私人账户及内部拓扑。不新增加密或异地备份机制。疑似泄露时停止提交与传播，保留现场交 Owner 处置并复验。

## 4. 验收依据与当前基线

LAG A01–A08 按[实施与验收](../plans/LAG-lan-api-governance/PLAN.md)区分现场、合成与工程结果。SCS-AC01–07 的 V0.3 修订见 [SCS 方案的验收清单](../plans/SCS-shared-compute-services/DESIGN.md#验收清单)，Owner 已审定。下表仅保留 DGB 的验收口径。每项结果绑定真实项目入口、工作树、环境、准确提交、检查时间、责任方及可取回回执。静态、模拟、实际运行与接受决定分别记录。历史验证仅覆盖相应版本。

| ID | 验收目标 | 通过条件与必备证据 |
|---|---|---|
| AC01 | 项目定义及实例化正确 | Owner 确认本文件全文、SHA-256 和固定 SPE 版本。1.01 核对主机、规范路径、关联根、执行根、`.bare` 与工作树双向登记、Git 归属、分支、完整 HEAD、适用远端及 Codex 启动记录。2.01/2.02 从目标独立读回正本路径、字节摘要和实际接入结果。SPE 源仓结果不能替代。 |
| AC02 | 工程规范和 Codex + Dot 生效 | 从目标入口追溯 PROJECT、CONSTITUTION、AGENTS、必要规则及工作计划，检查无旧 Claude、MJ-Agent 或重复规范的活动入口。Main 实际调度一项工作，Review 与 Validation 各自独立签回同一候选。 |
| AC03 | 个人公开仓单主线治理有效 | 核实新仓身份、公开范围、首次公开前的独立去标识结论和 Owner 对准确候选的授权。回读真实 `main` 保护、PR、必需 CI 及可信来源、讨论解决、平台必需人工批准数 0 和同版独审独验。查验实际 PR 与 Merge commit，确认无旧历史、Gitee、自托管 Runner 或 Harbor。若改为私有须先重审本项。 |
| AC04 | 凭据与 DGX 登记边界正确 | 复核唯一无值登记。用合成正反例验证忽略、索引与提交排除，独立核查实际公开候选无秘密、内部拓扑或其他禁发内容。不得获取真实凭据或做 DGX 联网测试，待配置项明确移交 SCS。 |
| AC05 | Local EAC 可用 | 核实根位于项目容器内、所有工作树与 Git 管理区外，权限、预算与空间可用。封存一份正式 DGB 验收材料，由独立方从任务索引按回执读回，逐项比对身份、版本、大小及 SHA-256。无需为验收创建备份或空目录。 |
| AC06 | 精简 CI 与本地入口有效 | 在准确候选上回读真实 GitHub-hosted CI。证明失败阻止合并，修复复测通过。Windows 单一入口的离线成功用例退出 0，失败用例退出非 0，报告与实际结果相符。全程不访问 DGX 或运行真实 GPU 任务，不推断 SCS 通过。 |
| AC07 | 首个工作闭环与 SCS 交接 | 核对 DGB Issue、分支、唯一主 PR、同版独审独验、获授权的合并及关单。独立回读 `main`、CI、保护与封存回执。保留旧仓只读来源清单，交接新基线、可借鉴项、DGX 未实测条件。Owner 确认工作级复盘表与收尾决定，核实任务最终状态。 |

合并前核对 AC01–AC06 的候选证据及全部门禁，合并后补齐只能在主线上验证的结果。Dot 汇总可核实的耗时与等待、失败与返工、人工介入、策略及会话连续性，将复盘表与收尾决定一并提交 Owner。仅按授权回收已核准的本次临时对象，保留主线、证据与旧仓。DGB 不以 SCS 运行结果为通过条件。

### DGB 交付前核对事项（历史）

| 事项 | 责任与时点 | 完成条件 |
|---|---|---|
| 本版审验 | Review、Validation 分别签回，Main 在合并前复核 | 核实本版差异、去标识、离线结果、实际 CI、保护和证据覆盖范围。缺证时暂停放行。 |
| 工作级交付 | Main 在每个动作前核对相应委托 | 分别核实合并、关单的条件与有效范围。合并后独立读回主线、CI、保护与正式证据。 |
| 交接与收尾 | Main、Dot 汇总，Owner 决定 | 核实旧仓只读来源、SCS 输入和未测条件，完成工作级复盘与接受记录。 |

SCS 的模型、运行时、真实接入及退役决策由其独立方案承接。范围、验收、重大选型或风险变化时暂停受影响动作，交 Owner 重新审定。

### 版本与接续

按 [DGB 任务导航](../plans/DGB-dgx-governance-bootstrap/PLAN.md)取回原始定义。DGB 交付版和 SCS 起点为 `63b79be83360a2d5f6d9fbec316dd1ee39ed88f5:docs/PROJECT.md`。当前修订按实际提交定位，以文件外的 SHA-256 校验。Main 记录准确版本与审验结果，Owner 决定接受范围。后续原位修订保留前版和决定链。

SCS 阶段一登记的 V0.2 及其接受记录保存在提交 `92a68f4a81d4739e118832b8ab232f62e8de9878` 的 `plans/SCS-shared-compute-services/` 中。
