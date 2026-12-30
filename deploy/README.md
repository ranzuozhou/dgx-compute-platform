# MSR #11 · Nemotron 部署与恢复

[V0.2 验收条件](../plans/MSR-model-service-replacement/ACCEPTANCE.md) · [当前权限](../docs/PROJECT.md#2-本阶段纳入的需求) · [LAG 消费契约](../plans/LAG-lan-api-governance/PLAN.md#消费契约)

## 阶段二仅做离线检查

在 Windows 工作树根使用 Node.js 22、Docker Compose v2 和 Git for Windows 的 sh。优先使用 Program Files 下 Git 自带的 sh，其他安装位置请在当前进程 PATH 中提供 sh。无需 Docker 引擎、服务配置或凭据。

```powershell
node scripts/verify.mjs msr-offline
$LASTEXITCODE
```

入口仅验证本项目的固定格式，顶层依次为顶格书写的 `name` 和 `services`，拒绝未使用的顶层卷等额外声明。用隔离环境、合成运行目录和标准输入执行 `docker-compose --profile '*' config`（缺少独立程序时用 `docker compose`），展开全部 profile，按 v2.38.2 的 JSON 形式核对项目、单服务、设备、命令、环境、端口、挂载和健康策略。故意缺少运行目录、改变配置以及用 shell 函数模拟健康响应，检查拒绝路径。退出 0 表示全部符合预期，1 表示断言失败，2 表示输入或检查无法完成。其他 Compose 版本若输出有差异，先查语义。此项未加入托管 CI。离线结果不确认真实路径、镜像内容、权限、可用性或恢复成功。

## 切换前置条件

以下为获批窗口内的 Linux 操作说明。Main 先核准准确候选、审验签件、操作人、消费者静默措施、资源余量、加载截止时刻、回退所需时间及权限。**任一项不明则保持旧实例运行。** 连接采样不能排除间歇请求，需核实 LA、旧调用方及其他定时来源。由获准者查明旧临时目录的持久依赖，无法核实时暂停。旧目录保留原位，禁止整体迁移或清理。

1. 从受控记录取得旧容器完整 ID `OLD_ID`、真实权重源目录 `OLD_MODEL`、旧网络、端口、四项原挂载、启动参数和原配置版本。确认旧实例唯一、可原样重启，无自动编排会与停切竞争。保留回退链。新项目名、容器名和默认网络不得与存量对象冲突。
2. 核对本机已有 linux/arm64 [镜像 digest](compose.yaml)、受控基线中的镜像 ID、镜像原入口及继承的 `NVIDIA_VISIBLE_DEVICES=all` 和 `NVIDIA_DRIVER_CAPABILITIES=compute,utility,video`。比对旧容器 Path/Args 完整前缀、`vllm serve /models/nemotron` 及其余实参。确认 GPU、内存、磁盘、版本与许可仍适用。缺失或漂移时停办，禁止拉取、构建及升级。
3. 复核只读解析器 `/opt/nemotron/super_v3_reasoning_parser.py` 的来源，并与受控基线逐字比对 SHA-256。按 [SCS 同版清单](../plans/SCS-shared-compute-services/DESIGN.md#唯一模型与运行时)确认整个 revision 的 17 分片、索引、配置、Tokenizer 和依赖文件。核实实际链接目标、共享 blob 和其他使用者，排除目录外旧根依赖。
4. 在受控 DCP 部署目录 `DCP_DEPLOY` 并排放置同版 [compose.yaml](compose.yaml) 和 [healthcheck.sh](healthcheck.sh)，比对摘要。用 LF，无 BOM，受信任所有者，分别为 0644、0755。镜像内须有 `/bin/sh` 和 curl；若无 curl，须有支持所列选项的 GNU wget 和 timeout。缺工具、选项失败、重定向或非 200 均失败，不换客户端重试。
5. `DCP_RUNTIME_DIR` 是独立、受控、可执行挂载上的绝对目录，位于 Git、旧根、权重和证据区外。禁止符号链接或复用旧缓存。核实宿主及容器映射后，在空闲父目录下用 `mkdir -m 1777 -- "$DCP_RUNTIME_DIR/tmp"` 新建空目录，已存在则停查。核实 10001:10001 能读三个只读源、写入临时目录并执行 JIT 产物。不要放宽其他路径权限。

## 获批后逐步切换

在已核实的本机 Docker 上操作。使用无额外 Compose 覆盖的干净进程，逐项核对变量，禁止空值。若目标模型的父路径缺失，只允许预建经批准的空父路径，**不得预建最终 revision 权重目录**。以下命令分步执行，每步先检查结果和真实状态。失败或状态不明立即停止前进，按下节定位恢复点。

```sh
NEW_MODEL=/data/models/nvidia/NVIDIA-Nemotron-3-Super-120B-A12B-NVFP4/4f0cf9daaeb7a4d5e23f80a00e7ed15f0e03caf6
export DCP_RUNTIME_DIR
dcp_compose() {
    docker compose --env-file /dev/null -p dgx-compute-platform -f "${DCP_DEPLOY:?}/compose.yaml" "$@"
}
dcp_compose config --quiet
dcp_compose config --format json
```

**停旧前必须完成现场核对。** `--quiet` 仅校验语法和配置，成功时没有输出。另执行上面的 `dcp_compose config --format json`，只在受控本机核对，渲染值不得外传。核准固定镜像 digest、唯一的回环端口映射 8000 → 8000/tcp，以及模型、解析器、健康脚本三个只读源和独立可写临时目录。逐一比对实际源路径、容器目标、读写模式、宿主权限和解析链接后的真实位置。模型目标尚未就位时核对原模型目录权限、目标父目录真实位置及预定 revision 名，移动后再核实完整目标。JSON 无输出、解析失败、任一项不符或无法确认即停，保持旧实例运行。

1. 预核新旧父目录可写、同文件系统、无嵌套和链接，目标不存在（含悬空链接），路径有独占控制，源目录可原路恢复。记录源目录设备号及 inode。先确认 GNU mv 支持 `--no-copy`、`-nT`，不满足时停止。确认调用静默后，执行 `docker stop "${OLD_ID:?}"`，核实已停、GPU 和回环 8000 已释放，保留容器、旧网络和原配置。
2. 执行 `mv --no-copy -nT -- "${OLD_MODEL:?}" "$NEW_MODEL"`。禁止跨盘复制。目标冲突时 `-n` 可能成功退出却未移动，必须确认原址消失、新址设备及 inode 与原记录一致，完整清单、只读权限和回退路径有效。
3. 执行 `dcp_compose create --no-build --pull never --no-recreate vllm`。用 `dcp_compose ps --all --quiet vllm` 定位并独立确认唯一新 ID，记为 `NEW_ID`。核实容器处于 created、项目与服务标签、默认网络归属、镜像 ID、Path/Args、非特权用户、NVIDIA all、私有 IPC、16 GiB shm、重启策略、四项挂载及回环 8000 端口映射。预期名为 `dgx-compute-platform-vllm-1`。禁止依名称猜测身份。
4. 再核旧实例停用及端口互斥，执行 `docker start "${NEW_ID:?}"`。绑定新 ID、启动时间、实际挂载、设备和监听。健康检查每 30 秒一次，探针 4 秒、Docker 超时 5 秒，重试 3 次，启动宽限 1200 秒。首次加载可能超过启动宽限，须单独设置就绪期限。按批准的独立截止时刻判断，未健康不得放行业务。异常退出、重启、资源异常、身份漂移或超时按预案回退。
5. 保持 LAG HTTPS 8443、TLS、调用方、SQLite、授权及回环后端不变。DCP 另获授权核 `GET /health` 和 `GET /v1/models`。Validation 用 LA 原配置仅发一次非敏感非流式 `POST /v1/chat/completions`，LA 的健康、模型列表、推理次数为 0/0/1。核 200、`nemotron-3-super`、正常结束、预期短答案和用量。按请求标识、网关实际目的、时间、端口唯一归属、新 ID 与旧实例停用状态交叉验证。超时或失败不重发、不直连。仅留脱敏证据，不记录凭据或完整请求。

## 回退与独立恢复

- **停旧前**停止本次操作。停旧后先核实两个 ID、端口和目录实际状态。新实例若在运行，执行 `docker stop "${NEW_ID:?}"`，确认已停且端口、GPU 已释放。未创建、未启动时跳过相应动作。禁止并行加载、自动重试或删除任何容器。
- **已移动**时先核对新址身份、原址空缺、无占用及同盘条件，再执行 `mv --no-copy -nT -- "${NEW_MODEL:?}" "${OLD_MODEL:?}"`，确认新址消失、原址设备与 inode、清单和权限恢复。未移动时直接核原址。两处均有、均无、身份不明或回退失败时保护现场，交 Main 和 Owner，禁止覆盖。
- **旧实例已停**且原挂载、网络、端口及配置齐备后，执行 `docker start "${OLD_ID:?}"`，核对原 ID、健康、模型和原 API。按预批范围验证恢复，额外推理另核授权。记录实际失败位置、恢复结果和未测项。
- **正式交付后的独立恢复**只用 DCP 同版文件、受控运行目录、正式模型位置、原位解析器及固定本地镜像。重核前置条件和互斥。已有准确的已停 DCP 容器时按 ID 启动，缺失时按第 3–5 步重建核验，无需旧工程。现存对象不符先停查。AC04–06 和最终接受完成后，旧运行资产仍须 Owner 具名批准方可退役。禁止批量清理。
