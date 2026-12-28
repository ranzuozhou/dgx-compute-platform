# DGB · 工程底座任务导航

**Work ID DGB · 本地实施计划 V0.1 · 执行中**　以[项目定义](../../docs/PROJECT.md)的 AC01–AC07 为唯一验收口径。本页只覆盖最小本地候选及其审验。总控方案和计划由 Main 按受控交接中的 DGB-DESIGN-V0.1、DGB-PLAN-V0.1 及审定范围核对，外部工作稿不授予操作权限。

## 接受基线

Owner 于 2026-12-28 14:00:36（UTC+8）接受 PROJECT V0.1-RC1 全文作为 DCP 定义与 DGB 范围、边界及验收依据。依据为该次定义决定及 Main 的目标项目交接。原文中的送审状态反映快照时点，保留不改。此决定不代表工程实例或交付已获接受。

| 核对对象 | 固定版本 |
|---|---|
| 可取回原文 | `d24f31b0a313bd3ab5a1dc9687114a0b2da0d3bd:docs/PROJECT.md` |
| 原始字节 SHA-256 | `8c744cb147f674b2da54c3c270179f67faadf2590e72fd5437fffb8b2e384ae1` |
| SPE | `39d57f2f809dd75e05363a278208bfea5feb7cdc`，见[规则与技能](../../AGENTS.md#固定-spe-导航) |

从上述提交取回原文，用 `git rev-parse d24f31b0a313bd3ab5a1dc9687114a0b2da0d3bd:docs/PROJECT.md` 和 `git hash-object --no-filters docs/PROJECT.md` 比对 Git 对象。用 `Get-FileHash -Algorithm SHA256 -LiteralPath docs/PROJECT.md` 复核本地字节。版本或摘要不符时保留现场，暂停采用。

## 范围与交接

本地分支 `local/dgb-public` 承接 Main 的隔离派工，提交以 `Refs: DGB` 关联。当前只用真实 Work ID。Main 在受控任务记录汇集准确提交、环境、时点、责任方、命令、结果与限制，后续据实关联 Issue、任务分支、唯一主 PR 和批次索引。

| 条件 | 本地交付与复验 | 后续责任及放行依据 |
|---|---|---|
| AC01、AC02 | Implementation 比对上述快照，核实裸仓和工作树登记，从 [README](../../README.md) 与 [AGENTS](../../AGENTS.md) 追溯正本、计划和固定规则 | Main 核对实际关联与调度。Review 读完整差异，Validation 从同一提交的目标入口独立复验 |
| AC03、AC06 | 审读 [CI 配置](../../.github/workflows/dgb.yml)，按[离线步骤](../../README.md#从工作树复验)逐项比对报告和退出码 | 首次公开须独立去标识审查和 Owner 具名批准。Main 另核真实托管运行、检查来源、失败阻断、修复复测和有效保护 |
| AC04 | 沿用 [RRG 唯一登记](../../docs/PROJECT.md#远程资源登记)。用合成路径核对项目忽略、真实索引与 HEAD 路径防线。不得接触真实配置 | 独立检查完整候选内容与提交元数据。可疑项阻断共享，交 Owner 处置并重验 |
| AC05 | Local 仅预览下述方法，无根绑定或预算时停止写入 | Main 核定边界、权限、预算与绑定，获准封存后由独立方按原回执逐项读回 |
| AC07 | 交接本地准确版本、测试结果和缺口。旧仓、真实 DGX 及 SCS 均未纳入本次操作 | Main 另核真实任务闭环、主线与证据，补齐获准的只读来源清单及 SCS 未测条件。Dot 汇总复盘，由 Owner 决定收尾 |

缺少独立签回、有效保护、正式证据或动作委托时，保持相应步骤未完成。候选变化后在新版本重验，保留前版与失败记录。

## Local EAC 读回

1. 从 [PROJECT 的 EAC 约定](../../docs/PROJECT.md#工程资产中心eac)与本机受控记录核对位置选择。首次封存前，Main 核实批准的专属根在项目容器内，与全部工作树、Git 管理区和待回收区互不包含。核实根及父目录权限、替换风险、容量、预算和保留余量。条件未知时只预览，不建目录。
2. 获准封存后，在树外执行索引独立保留根别名、`evidence/<environment>/DGB/<run-id>` 批次身份、清单相对路径、SHA-256 和状态。按原索引定位，不能用待查清单现算回填预期值。
3. 独立读回者在已核实工作树中，用 Node.js 22 与 Git，向固定 SPE 的 `supporting-library/automation/eac.mjs readAsset` 通过标准输入传入 UTF-8 JSON。按同版 `standards/documentation/engineering-assets.md` 组合项目、Local 位置、已确认的根别名、工作树、批准绑定及原 `identity`（kind、environment、workId、runId）。`expectedSha256` 取原回执的清单摘要。
4. 要求退出 0、状态 `confirmed`，逐项比对项目、批次、版本、清单、材料名称、大小与 SHA-256，核实限制和责任方。缺件、摘要不符或状态未知时保留原件，暂停放行与回收。完整性核对与工作接受分别记录。
