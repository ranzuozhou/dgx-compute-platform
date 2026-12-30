# LAG #9 · 实施与验收

[需求与变更记录](INTENT.md) · [工作项](https://github.com/ranzuozhou/dgx-compute-platform/issues/9) · [项目定义](../../docs/PROJECT.md)

## 消费契约

[正式入口](../../lag/serve.mjs)只绑定指定私有 IPv4 的 HTTPS 端口 8443，仅接收指定客户端的直接 TCP 连接。后台固定走本机回环。通过受控交接取得地址、项目证书与独立 Key。只在项目客户端信任该证书，核对有效期和地址，禁止全局放宽验证、自动重试或失败后直连。

各请求使用单个 `Authorization: Bearer <API_KEY>` 头和准确路径，不带查询串。接口许可与模型许可按请求核实。

| 请求 | 行为 | LAG 阶段覆盖 |
|---|---|---|
| `GET /health` | 成功返回 `status=ok`，无请求体 | 合成 |
| `GET /v1/models` | 只列出获准且可用的模型，无请求体 | 合成 |
| `POST /v1/chat/completions` | 默认返回 JSON 文本答案和可用的用量字段。指定 `stream=true` 时返回 [SSE 文本增量](#sag-流式响应) | 合成及真实 LAN，仅非流式 |

POST 使用 UTF-8 JSON 和 `Content-Type: application/json`。下例只展示请求体。

```json
{"model":"nemotron-3-super","messages":[{"role":"user","content":"请简短回答。"}],"stream":false,"max_tokens":32,"temperature":0}
```

消息角色限 `system`、`user`、`assistant`，内容须为非空文本。输出预算也可用 `max_completion_tokens`，两字段互斥。温度范围 0 至 2，默认 0。网关固定关闭思考模式，如指定 `chat_template_kwargs`，只接受 `enable_thinking=false`。不支持工具或透传其他字段。LAG 现场验证仅覆盖非流式请求，`stream` 为 false 或省略。

非流式响应须检查 HTTP 状态、响应模型、`choices[0].finish_reason=stop` 与非空 `message.content`。401 核查 Key，403 核查调用方状态与权限，429 核查预算或占用。502、503、504 等异常保留请求标识交平台核实，不推断上游未执行。

### SAG 流式响应

现役网关沿用同一授权入口和 `nemotron-3-super`。在上述 POST 中指定布尔 `stream=true`，关闭客户端自动附加的 `stream_options`。请求体最多 16,384 个 UTF-8 字节，输出默认及上限 128 token，单在途。请求接收限 10 秒，流式全程从接收请求起限 60 秒。上游和下游响应体各自累计最多 256 KiB，包含帧和终止符。见[完整字段与双增量样例](../SAG-streaming-api-governance/DESIGN.md#awi-消费契约与离线样例)。

收到 200 和 `text/event-stream` 后，按空行读取 UTF-8 事件，核对模型和请求标识，只拼接 `choices[0].delta.content`。总文本须含非空白字符。最后依次读取一个 `finish_reason=stop` 的终帧（`delta` 为空对象）、一个 `data: [DONE]` 和正常 EOF。按事件顺序判定，两个终态事件可以同包、同时间戳。

网关发送响应头前的应用错误仍为 JSON。流中失败时 HTTP 状态保持 200，网关中断响应，不追加 JSON 或补发成功终态。超时、取消、截断、终态缺失、重复或乱序均按失败处理，丢弃未完成回答，保留 `X-Request-Id` 供核查。真实调用的[验收范围](../SAG-streaming-api-governance/ACCEPTANCE.md#ac05-现场结果与限制)限传输，未验收 AWI 接入。

## 在本机复验

在隔离工作树根使用 Node.js 22.18 和 OpenSSL。Node 的内置 SQLite 模块在该版本会显示实验性提示。测试不要求下载模型、启动 Docker、配置真实服务或安装系统信任根。

```powershell
node --test --test-reporter=tap --test-concurrency=1 lag/offline.test.mjs lag/lan.test.mjs
$LASTEXITCODE
```

[授权及流式测试](../../lag/offline.test.mjs)和[监听测试](../../lag/lan.test.mjs)只使用临时测试身份、证书与本机回环端口。检查实际执行的测试、断言和退出码。应有 29 项通过，退出 0，无失败、跳过、取消或待办。不要把真实凭据或现有服务地址传入测试。

| 条件 | 验证动作 | 可观察结果 |
|---|---|---|
| A02 身份和生命周期 | 分别登记两个调用方，变更权限，轮换、撤销或停用后重新打开登记库 | 新旧 Key 按各自状态生效，其他调用方不受影响。库中没有 Key 明文 |
| A03 授权和转发 | 从 HTTPS 入口验证健康、列表和非流式短对话，切换接口权限与模型权限，检查非法请求和上游异常 | 只显示获准模型。拒绝时合成上游计数不增加，超时与其他故障可区分，无重试或备用路径 |
| A04 最小审计 | 以请求标识对照成功、拒绝和超时记录，检查用量缺失、保留上限及敏感内容 | 每项结果可追溯，未知用量与零值分开。审计不保留密钥、授权头、消息原文或内部错误详情 |

## 本地接口与退出边界

调用方只可通过 HTTPS 使用 `GET /health`、`GET /v1/models` 和 `POST /v1/chat/completions`。逐请求核对 Bearer 身份及权限。管理操作只在受控本地执行，不提供远程管理路由。调用方不得透传任意目标、上游凭据或其他路由。

1. 用 [openRegistry](../../lag/registry.mjs) 打开位于工作树外、私有目录内的绝对文件路径。仅首次初始化时显式传入 `{ create: true }`。Windows 由运行者预置目录 ACL，不能依赖默认继承。库丢失时停止接入，不自动重建。
2. 用 `register({ callerId, name, ownerRef, purpose })` 登记调用方。新身份没有授权。用 `setAccess(callerId, { routes, models })` 一次替换两份许可清单。接口名只允许 `health`、`models`、`chat`。每个调用方独立操作。
3. `issue(callerId)` 一次返回随机 Key 与标识。测试只在内存中使用明文。轮换时先签发、验证新 Key，再用 `revoke(callerId, keyId)` 撤销旧 Key。用 `setEnabled(callerId, false)` 停用整个调用方。不要记录签发返回值。
4. 向 [startGateway](../../lag/gateway.mjs) 传入登记库、临时证书与私钥、合成上游端口及模型标识。入口自动选择回环端口。默认请求体上限 16 KiB，输出上限 128 token，同一时刻只转发一项，上游超时上限 60 秒。详见[契约检查](../../lag/contract.mjs)。
5. 用响应头 `X-Request-Id` 对应 `audit()` 中的一行记录。已作出转发决定但未完成的请求须按待核处理。默认清理超过 7 天或超出最近 10,000 条的审计记录，测试可使用更小的上限。用量未返回时按未知处理。

本地验证结束时单独关闭入口并释放登记库，检查上游仍可独立运行，再由测试清理自己的合成资源。停止入口不会授予直连权限。恢复时应重新打开相同登记状态，确认已撤销的 Key 仍被拒绝。

## 现场结果与回退

- **A01、A05**　按 V0.3 核实既有健康实例和回环后台。独立入口使用私有 Node.js 22 运行时，指定客户端通过项目内证书验证。没有新增模型实例或变更原服务。
- **A06**　同一客户端经可信 HTTPS 发出两次短对话请求。无效 Key 返回 401，记录显示未转发。有效 Key 返回 200，答案及用量已核对，仅一次真实推理。原共享服务保持正常。测试不保证后续可用性、并发能力或应用兼容性。
- **A07**　入口按批准保留运行，未配置开机自启。已核可回退性，未做现场恢复演练。若须撤回，获准操作者核实进程与监听归属，向独立入口发送 SIGTERM，确认端口释放和原服务健康。按撤回范围在登记库撤销专用 Key，并从项目客户端移除对应证书信任。保留登记库与审计。再次启用前核实私有目录权限、证书、来源、授权状态和上游健康。不得重建空库绕过撤销记录。
- **A08**　以 Issue 关联的唯一主 PR 核对实际候选、公开内容、独立审验、保护和必需 CI。合并后按主线提交回读 CI 及 Local EAC 正式证据。工程结果和 Owner 接受决定分开记录。
