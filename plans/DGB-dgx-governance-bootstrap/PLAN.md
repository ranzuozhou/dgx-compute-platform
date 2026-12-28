# DGB · 工程底座任务导航

**Work ID DGB · 工程底座交付计划 · 执行中**　[Issue #1](https://github.com/ranzuozhou/dgx-compute-platform/issues/1) 由分支 `feature/1-dgx-governance-bootstrap` 和唯一主 [PR #2](https://github.com/ranzuozhou/dgx-compute-platform/pull/2) 承接，目标为 `main`。PR 尚未合并，Issue 尚未关闭。以[项目定义](../../docs/PROJECT.md)的 AC01–AC07 为唯一验收口径。Main 按 DGB-DESIGN-V0.1、DGB-PLAN-V0.1 和已确认范围核对交付。

## 接受基线

Owner 于 2026-12-28 14:00:36（UTC+8）接受 PROJECT V0.1-RC1 全文作为 DCP 定义与 DGB 范围、边界及验收依据。原文的送审状态反映快照时点。该决定仅覆盖定义原件，后续治理修订和交付结果分别核定。

| 核对对象 | 固定版本 |
|---|---|
| V0.1-RC1 原件 | `d24f31b0a313bd3ab5a1dc9687114a0b2da0d3bd:docs/PROJECT.md`，19218 字节 |
| 原件 SHA-256 | `8c744cb147f674b2da54c3c270179f67faadf2590e72fd5437fffb8b2e384ae1` |
| SPE | `39d57f2f809dd75e05363a278208bfea5feb7cdc`，见[规则与技能](../../AGENTS.md#固定-spe-导航) |

**原件复核**　在拥有上述历史对象的工作树根运行以下只读命令，按上表比对长度和摘要。直接读取 Git 对象，避免文本管道转换换行。若历史对象缺失，暂停该项核验。

```powershell
node -e "const b=require('node:child_process').execFileSync('git',['cat-file','blob','d24f31b0a313bd3ab5a1dc9687114a0b2da0d3bd:docs/PROJECT.md']); console.log(b.length,require('node:crypto').createHash('sha256').update(b).digest('hex'))"
```

**现行修订复核**　在干净工作树核准完整 HEAD 后，比对下面两个 Git 对象 ID。第三条命令计算的是当前文件摘要，应与同版[离线报告](../../README.md#从工作树复验)的 `projectSha256` 及[工作流](../../.github/workflows/dgb.yml)中的预期值一致。现行修订沿用原业务范围及验收条文，治理记录已更新，原件摘要仅用于上一步。

```powershell
git rev-parse HEAD:docs/PROJECT.md
git hash-object --no-filters docs/PROJECT.md
Get-FileHash -Algorithm SHA256 -LiteralPath docs/PROJECT.md
```

## 范围与交接

任务提交用 `Refs: #1` 关联，合并和关单分别核对委托。主线保护与检查来源见[仓库策略](../../docs/PROJECT.md#版本控制与交付)。以下为 PR #2 的历史记录，状态仅对应当时版本。

| PR 分支提交 | 检查记录 | 当时结果 |
|---|---|---|
| `eb1f7ab06d1369e55bcb99e9788b6e0ce249c0a1` | `52244430299` | 增加仓库策略后，定义摘要不匹配，必需检查失败，合并状态为 `BLOCKED`。 |
| `a507ee33118adb41765e7de66b428e2e2ef9493e` | `52244550715` | 只同步离线入口和工作流两处校验摘要，复测通过，合并状态为 `CLEAN`。 |

本轮从第二笔提交继续修订治理记录。Main 通过受控索引交接准确版本、批次及证据。对新候选重新核对 PR head、base、平台受检提交、实际工作流和检查结论。历史 `CLEAN` 不授予合并权限。

| 条件 | 本地交付与复验 | 后续责任及放行依据 |
|---|---|---|
| AC01、AC02 | Implementation 分别复核原件和现行修订，核实裸仓与工作树登记，从 [README](../../README.md) 与 [AGENTS](../../AGENTS.md) 追溯正本、计划和固定规则 | Main 核对实际关联与调度。Review 读完整差异，Validation 从同一提交的目标入口独立复验 |
| AC03、AC06 | 审读 [CI 配置](../../.github/workflows/dgb.yml)，按[离线步骤](../../README.md#从工作树复验)逐项比对报告和退出码 | Main 保留首次公开的去标识审查与授权依据，复核本版托管检查、来源、有效保护和讨论解决状态 |
| AC04 | 沿用 [RRG 唯一登记](../../docs/PROJECT.md#远程资源登记)。用合成路径核对项目忽略、真实索引与 HEAD 路径防线。不得接触真实配置 | 独立检查完整候选内容与提交元数据。可疑项阻断共享，交 Owner 处置并重验 |
| AC05 | 既有批次已封存并独立读回，版本范围见下节 | Main 核对变更对证据覆盖的影响。若需补证，按原规则另行封存与读回，保留既有批次 |
| AC07 | 交接本地准确版本、测试结果和缺口。旧仓、真实 DGX 及 SCS 均未纳入本次操作 | Main 另核真实任务闭环、主线与证据，补齐获准的只读来源清单及 SCS 未测条件。Dot 汇总复盘，由 Owner 决定收尾 |

缺少独立签回、有效保护、正式证据或动作委托时，保持相应步骤未完成。候选变化后在新版本重验，保留前版与失败记录。

## Local EAC 读回

按 [PROJECT 的 EAC 约定](../../docs/PROJECT.md#工程资产中心eac)，`DCP-LOCAL` 已绑定并按现有设计使用。提交 `a507ee33118adb41765e7de66b428e2e2ef9493e` 的本地验收批次已用固定 SPE 工具封存，独立读回通过。原批次只证明该版本的材料可取回，不能改指本次修订。

1. 由 Main 受控交接原任务索引。独立读回者核对 Owner 管理的绑定记录、原批次身份和独立保存的清单摘要。
2. 按固定 SPE 的 `standards/documentation/engineering-assets.md` 使用 `supporting-library/automation/eac.mjs readAsset`。传入批准的绑定和原 `identity`，以原回执中的清单摘要作为 `expectedSha256`。
3. 要求退出 0、状态 `confirmed`，逐项核对项目、版本、批次、材料名称、大小和 SHA-256。遇到缺件或不符时保留现场，暂停放行与回收。索引、绑定详情、原件及回执均留在受控位置。
