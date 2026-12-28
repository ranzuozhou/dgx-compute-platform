# DGX Compute Platform（DCP）

DCP 计划让多个应用通过 HTTP 共用模型推理服务。[SCS · Issue #3](https://github.com/ranzuozhou/dgx-compute-platform/issues/3) 处于阶段二。Owner 已选择由 DCP 接管现有 Nemotron 共享服务，按逻辑文件树登记现有目录和挂载。[需求基线](plans/SCS-shared-compute-services/INTENT.md)保留 V0.2 审定记录。V0.3 [方案与验收条件](plans/SCS-shared-compute-services/DESIGN.md)及[实施计划](plans/SCS-shared-compute-services/PLAN.md)仍待审定，阶段三尚未获批。

Main 只读盘点时，Docker 将现有容器标为 `healthy`。真实 HTTP 调用、转发和恢复均未验证。现有实例保持运行，不新增部署、不停机。Qwen 取件安排已撤销，Local Agent（LA）继续暂停。

**DGB 工程底座已交付。** [PR #2](https://github.com/ranzuozhou/dgx-compute-platform/pull/2) 已合入 `main`（`63b79be8`），[Issue #1 已关闭并交接](https://github.com/ranzuozhou/dgx-compute-platform/issues/1#issuecomment-8143406126)。下方 Windows 入口只做离线检查。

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

[离线入口](scripts/verify.mjs)每次只接受一个用例名，向标准输出写一行 JSON 报告，包含 DGB、模式、用例、实际 HEAD、当前 PROJECT 摘要、逐项结果和退出码。报告不落盘。按需由获准的执行者在树外保全原始输出。

| 用例 | 合成输入 | 预期结果 |
|---|---|---|
| `success` | 允许跟踪的文档路径 | 全部检查为真，`ok=true`，退出 0 |
| `failure` | 内存列表中额外混入 `lab/.env.local` | 仅 `fixture=false`，`ok=false`，退出 1 |

其他参数或无法完成核对时返回错误报告并退出 2。任何额外失败都须排查。故意失败只验证本地拒绝行为。两次调用均不写 Git、生成凭据文件或发出网络请求。

## 工程入口

- [项目定义](docs/PROJECT.md)记录当前范围和工程约束。[DGB 任务导航](plans/DGB-dgx-governance-bootstrap/PLAN.md)保留合并前的历史快照和 V0.1-RC1 原件复核方法。
- [工程宪法](docs/CONSTITUTION.md)为长期原则草案。[Agent 入口](AGENTS.md)定位固定 SPE、实际适用规则及文档核验方法。
- [忽略规则](.gitignore)排除本机配置、变体及常见凭据文件。[检出规则](.gitattributes)防止 PROJECT 在检出时发生换行转换。脚本只检查路径和指定工程文件，不能识别普通文件中误写的敏感内容。提交前仍须审读全部拟提交差异。
- [CI 配置](.github/workflows/dgb.yml)在 GitHub 托管的 Windows 作业上检查推至 `main` 的提交及以 `main` 为目标的 PR。必需检查运行脚本语法检查和两种离线用例。可查阅[历史失败阻断与修复记录](plans/DGB-dgx-governance-bootstrap/PLAN.md#范围与交接)，当前提交的实效须单独核实。

Main 维护任务与交接，Implementation 随变更同步入口、配置和验证方法。正式证据按[任务中的 Local EAC 读回步骤](plans/DGB-dgx-governance-bootstrap/PLAN.md#local-eac-读回)保存在工作树外。
