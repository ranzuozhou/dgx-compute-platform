# DGX Compute Platform（DCP）

DCP 计划让多个应用通过 HTTP 共用算力服务。当前工作 **DGB** 只提供工程底座的本地候选。入口在 Windows 工作树内离线检查项目定义、文档导航和 Git 文件保护。它不读取连接配置，也不探测 DGX。真实服务与消费者联调归后续 SCS。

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

[离线入口](scripts/verify.mjs)只接受一个固定用例名。每次向标准输出写一行 JSON 报告，包含 DGB、模式、用例、实际 HEAD、定义摘要、逐项结果和退出码。报告不落盘。按需由获准的执行者在树外保全原始输出。

| 用例 | 合成输入 | 预期结果 |
|---|---|---|
| `success` | 允许跟踪的文档路径 | 全部检查为真，`ok=true`，退出 0 |
| `failure` | 内存列表中额外混入 `lab/.env.local` | 仅 `fixture=false`，`ok=false`，退出 1 |

其他参数或无法完成核对时返回错误报告并退出 2。任何额外失败都须排查。故意失败只验证本地拒绝行为。两次调用均不写 Git、生成凭据文件或发出网络请求。

## 工程入口

- [项目定义](docs/PROJECT.md)保留送审时的全文和状态。Owner 的定义接受范围、可取回版本及当前工作见 [DGB 任务导航](plans/DGB-dgx-governance-bootstrap/PLAN.md)。
- [工程宪法](docs/CONSTITUTION.md)为长期原则草案。[Agent 入口](AGENTS.md)定位固定 SPE、实际适用规则及文档核验方法。
- [忽略规则](.gitignore)排除本机配置、变体及常见凭据文件。[检出规则](.gitattributes)保护已审快照的原始字节。脚本只检查路径和指定工程文件，不能识别普通文件中误写的敏感内容。提交前仍须审读全部拟提交差异。
- [CI 配置](.github/workflows/dgb.yml)供 GitHub 托管的 Windows 作业使用，覆盖推至 main 和以 main 为目标的 PR。语法检查和离线用例共用本地脚本。尚无真实运行、必需检查来源或保护生效结论。

Main 维护任务与交接，Implementation 随变更同步入口、配置和验证方法。正式证据按[任务中的 Local EAC 读回步骤](plans/DGB-dgx-governance-bootstrap/PLAN.md#local-eac-读回)保存在工作树外。
