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

POST 使用 UTF-8 JSON 和 `Content-Type: application/json`。以下显式非流式请求仍受支持。需要流式输出时可只给 `model`、`messages` 和 `stream=true`，见[离线样例](../SAG-streaming-api-governance/DESIGN.md#awi-消费契约与离线样例)。

```json
{"model":"nemotron-3-super","messages":[{"role":"user","content":"请简短回答。"}],"stream":false,"max_tokens":128,"temperature":0,"chat_template_kwargs":{"enable_thinking":false}}
```

| 请求字段 | 现行约定 |
|---|---|
| `model`、`messages` | 模型为 `nemotron-3-super`。消息数组非空，每项仅含 `role` 和 `content`。角色限 `system`、`user`、`assistant`，文本须含非空白字符。 |
| `stream`、`temperature` | `stream` 为布尔值，省略或 `false` 返回 JSON。温度为 0 至 2 的有限数，默认 0。 |
| `max_tokens`、`max_completion_tokens` | 至多指定一个，须为正安全整数，统一按 `max_tokens` 转发。省略时不补值。网关不再设置 128 token 默认值或上限。 |
| `chat_template_kwargs` | 如提供，仅含布尔值 `enable_thinking`，可显式开启或关闭。省略时不注入思考开关。 |

拒绝其他字段，包括 `tools`、`stream_options`。关闭客户端自动附加的用量选项。实际输出受模型、剩余上下文和思考开销等因素影响。网关只在显式指定长度且上游提供有效 `completion_tokens` 时核对是否超限。缺失用量按未知处理。

含历史的完整序列化请求体最多 16,384 个 UTF-8 字节，接收限 10 秒。网关同时只转发一项，不排队。长回答加入历史后须重新预检下一轮请求体。非流式上游仍限 60 秒，聚合响应体最多 256 KiB。JSON 对话只接受 HTTP 200、模型匹配、唯一答案含非空白 `message.content` 且 `finish_reason=stop`。

400 核查字段与类型，401 核查 Key，403 核查调用方状态与权限，404 或 405 核查路径与方法，429 核查请求体大小、显式输出限制或占用。502（上游错误或响应不合规）、503（服务或登记审计不可用）、504（超时）等异常保留 `X-Request-Id` 交平台核实，不推断上游未执行。

### SAG 流式响应

[SOT #17](https://github.com/ranzuozhou/dgx-compute-platform/issues/17) 已移除网关 SSE 全程 60 秒期限和上下行各 256 KiB 的累计限制。网关按下游背压转发，单个未完成事件仍占内存。没有额外空闲计时器，连接持续无进展时可能长期占用唯一转发位置。消费者取消时须断开请求，让网关中止上游并释放占用。

收到 HTTP 200 和 `text/event-stream` 后，按空行组装 UTF-8 事件。核对模型、请求标识和唯一的 `index=0`，按序拼接 `delta.content`，保留原有空白。上游结束帧若附带正文，网关先发这段正文。全篇须含非空白字符。网关不下发推理内容、工具字段或用量。

网关须收到上游唯一的 `stop` 或 `length`，其后可有一帧 `choices=[]` 且含合法用量的尾帧，再收到唯一 `[DONE]` 和完整 HTTP EOF。流中提供的 `prompt_tokens`、`completion_tokens`、`total_tokens` 须为非负安全整数。最终审计写入成功后才下发空 `delta` 的对应终帧及 `data: [DONE]`。客户端还须确认正常 EOF。按事件顺序判断，允许同包或相同时间戳。

| 客户端观察 | 处理 |
|---|---|
| 唯一 `finish_reason=stop`，随后唯一 `[DONE]` 和正常 EOF | 完成，审计结果为 `ok`。可按应用规则提交回答。 |
| 唯一 `finish_reason=length`，随后唯一 `[DONE]` 和正常 EOF | 截断，审计结果为 `truncated`。提示截断，可临时展示和复制正文，不写入历史或记忆，不自动续写。 |
| 非法、缺失、重复、乱序或多余事件，正文全空白，取消或异常断流 | 失败，不提交、不重发。保留请求标识，不能仅凭 200、部分正文或 SDK 迭代结束判定成功。 |

发送响应头前的应用错误仍返回 JSON。发头后发生上游、解析或审计错误时网关中断响应，HTTP 状态仍为 200，不追加 JSON 或补造终态。

### SOT 现场验收

2026-12-31，网关按 [PR #19 合入版本](https://github.com/ranzuozhou/dgx-compute-platform/commit/edb07f66e56ca440196a3167359501e72d1a7192) 仅替换 `contract.mjs` 和 `gateway.mjs`。Owner 接受 AC06 限定结果。两次顺序请求均经原授权入口，HTTP 200，审计 `ok`，未重试或续写。

- 旧显式参数 JSON 正常 `stop`，短答与预期完全一致。此次仅验证网关兼容。
- 仅指定模型、消息与流式开关的 SSE 收到 159 段正文，随后依次收到唯一 `stop`、唯一 `[DONE]` 和正常 EOF。原样正文多两个前导 LF，逐字节比对未通过，来源未确定。按[在役模型版本](../SAG-streaming-api-governance/DESIGN.md#责任与基线)的分词器重算，实收 717 字节为 159 token，仅去掉这两个 LF 后与样文一致，715 字节为 158 token。两者均超过 128。上游未提供用量，段数不作计量依据。

`length`、异常流以及跨 60 秒且上下行均超过 256 KiB 后继续输出的结果仅来自同版离线验证。未验收 AWI 端到端接入、并发性能或现场恢复。[SAG 传输验收](../SAG-streaming-api-governance/ACCEPTANCE.md#ac05-现场结果与限制)保留当时结论。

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
4. 向 [startGateway](../../lag/gateway.mjs) 传入登记库、临时证书与私钥、合成上游端口及模型标识。测试入口自动选择回环端口。按[消费契约](#消费契约)分别检查请求、非流式响应和 SSE，字段校验见[请求与响应实现](../../lag/contract.mjs)。
5. 用响应头 `X-Request-Id` 对应 `audit()` 中的一行记录。已作出转发决定但未完成的请求须按待核处理。默认清理超过 7 天或超出最近 10,000 条的审计记录，测试可使用更小的上限。用量未返回时按未知处理。

本地验证结束时单独关闭入口并释放登记库，检查上游仍可独立运行，再由测试清理自己的合成资源。停止入口不会授予直连权限。恢复时应重新打开相同登记状态，确认已撤销的 Key 仍被拒绝。

## 现场结果与回退

- **A01、A05**　按 V0.3 核实既有健康实例和回环后台。独立入口使用私有 Node.js 22 运行时，指定客户端通过项目内证书验证。没有新增模型实例或变更原服务。
- **A06**　同一客户端经可信 HTTPS 发出两次短对话请求。无效 Key 返回 401，记录显示未转发。有效 Key 返回 200，答案及用量已核对，仅一次真实推理。原共享服务保持正常。测试不保证后续可用性、并发能力或应用兼容性。
- **A07**　入口按批准保留运行，未配置开机自启。已核可回退性，未做现场恢复演练。若须撤回，获准操作者核实进程与监听归属，向独立入口发送 SIGTERM，确认端口释放和原服务健康。按撤回范围在登记库撤销专用 Key，并从项目客户端移除对应证书信任。保留登记库与审计。再次启用前核实私有目录权限、证书、来源、授权状态和上游健康。不得重建空库绕过撤销记录。
- **A08**　以 Issue 关联的唯一主 PR 核对实际候选、公开内容、独立审验、保护和必需 CI。合并后按主线提交回读 CI 及 Local EAC 正式证据。工程结果和 Owner 接受决定分开记录。
