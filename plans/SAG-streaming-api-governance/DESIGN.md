# SAG｜流式 API 支持 · 设计 V0.1

2026-12-30 · [Issue #13](https://github.com/ranzuozhou/dgx-compute-platform/issues/13) · 阶段一契约。Owner 批准启动阶段一，以下行为是待实现和验证的目标。参见[实施计划](PLAN.md)与[验收清单](ACCEPTANCE.md)。

## 责任与基线

[项目定义](../../docs/PROJECT.md)中的局域网 API 负责推理传输、模型身份、授权、限额和审计。沿用 [LAG 消费契约](../LAG-lan-api-governance/PLAN.md#消费契约)，仅补充同一短对话接口的增量响应。Local-Agent 的 AWI 负责 Agent、Web、记忆及 AG-UI 转换。排除第二套入口、公网、工具调用、公开推理、扩容、重试、新依赖及模型部署。

- 本地与仓库 main 同为 `770ca09b5919da2b75f937cd36e0fd83e2e935a2`。从 LAG 合入 `52b5044d42a48f907179009ddef605c976bfe063` 至该提交，lag 目录树均为 `60e8f3964e8e2b60f551f79dd2038823da0eb860`。[请求校验](../../lag/contract.mjs)拒绝 true 并固定输出 false，[网关](../../lag/gateway.mjs)聚合上游后发 JSON，[离线反例](../../lag/offline.test.mjs)要求 400 且无转发。网关已有明确限制，模型能否真实分段仍待实测。
- [SCS 版本](../SCS-shared-compute-services/DESIGN.md)、[MSR](../MSR-model-service-replacement/DESIGN.md) 与[部署定义](../../deploy/compose.yaml)对应 NVIDIA Nemotron-3-Super-120B-A12B-NVFP4，revision `4f0cf9daaeb7a4d5e23f80a00e7ed15f0e03caf6`，vLLM `0.17.1+bd67d66a`，镜像 SHA-256 `447995cbb57e6c7cf792cab95e9852e5f62b5fb6d2f39e030fa4eda9a54eadb4`，super_v3 独立解析器 SHA-256 `f7fc71d1697ed79931787cf7485ee297365a41c3442cc1e05e6ebab43e0a39c1`。保留 qwen3_coder 配置，不开放工具。
- 已核 LAG、MSR 封存结果。MSR 后续记录确认旧推理容器和旧专属网络已退役，保留唯一 DCP 同版实例和原 HTTPS 网关。PROJECT 中切换期的旧实例恢复条件已过期。以上为最近验收依据，阶段一未接入现场。现场前须重新比对实际身份与网关模块。回退对象仅为原网关。

## AWI 消费契约与离线样例

沿用可信 HTTPS、指定客户端、独立 Bearer Key、准确路径 `POST /v1/chat/completions`、无查询串、UTF-8 JSON。网关在读取请求体前后校验身份、路由和模型权限。上游仅走固定回环。禁止放宽 TLS、自动重试、直连或用完整文本模拟增量。

| 输入或预算 | 约定 |
|---|---|
| model、messages | 固定 nemotron-3-super。非空数组，每项仅 role 和非空白字符串 content，角色限 system、user、assistant。 |
| stream | 仅布尔 true 进入 SSE，false 或缺省沿用 JSON，其他类型 400。拒绝未知字段，包括 stream_options、tools。客户端关闭自动附加用量选项。 |
| 其余白名单 | max_tokens 或 max_completion_tokens 至多一个，正整数，默认及上限 128。temperature 为 0–2 有限数，默认 0。chat_template_kwargs 如提供只接受 enable_thinking=false，上游固定关闭。 |
| 限额 | AWI 按实际序列化请求体预检 16,384 UTF-8 字节。单在途，无排队。流式从网关接收请求开始计全程 60 秒，分片与背压不重置期限。上游原始响应体及下游重序列化响应体各自累计最多 256 KiB，含帧与终止符，预留终态空间。既有非流式路径保持。 |

合成请求体如下。样例仅在离线事件源使用。

```json
{"model":"nemotron-3-super","messages":[{"role":"user","content":"请回答你好"}],"max_tokens":16,"stream":true}
```

成功响应为 200、`Content-Type: text/event-stream`（UTF-8）、`Cache-Control: no-store` 和 `X-Request-Id`。示例请求标识 mock-01。每个 data 事件后有一个空行。离线源依次发出前两帧，等待消费者确认可见后再送终态。

```text
data: {"id":"chatcmpl-mock-01","object":"chat.completion.chunk","created":1800000000,"model":"nemotron-3-super","choices":[{"index":0,"delta":{"content":"你"},"finish_reason":null}]}

data: {"id":"chatcmpl-mock-01","object":"chat.completion.chunk","created":1800000000,"model":"nemotron-3-super","choices":[{"index":0,"delta":{"content":"好"},"finish_reason":null}]}

data: {"id":"chatcmpl-mock-01","object":"chat.completion.chunk","created":1800000000,"model":"nemotron-3-super","choices":[{"index":0,"delta":{},"finish_reason":"stop"}]}

data: [DONE]

```

- 按 UTF-8 严格增量解码，处理 TCP 任意分片、跨字节字符、LF/CRLF 和同包多事件。按空行组装事件，多个 data 行按换行拼合。只重建样例字段。id 为 chatcmpl- 加请求标识，created 为开始时的 Unix 秒，模型和元数据全程一致。仅单一 index 0 文本，保留文本原有空白。上游纯角色、空增量和合法用量尾帧不计文本。禁止转发原始帧、推理、工具和内部字段。
- 逐段及时发出非空文本。上游末帧同时有文本与 stop 时先处理文本。完整成功要求总文本非空白、唯一正常 stop、随后唯一 [DONE]、上游正常结束且审计成功。缓存终态到上述条件满足，再依次发送空 delta 的 stop 和 [DONE]。重复终态、额外内容、错误模型、截断、length 或非法事件均失败。双增量是指定验收样例的判据，不能人为拆字凑数。
- 响应头前保持 JSON 错误体 `{"error":{"code":"…"}}` 和请求标识。400 输入不合法，401 身份错误，403 禁用或无权，404/405 路径或方法错误，429 输入、输出预算或 busy。上游非 200（503 除外）、非 SSE、格式或完成错误为 502，不可用或登记审计失败为 503，超时为 504。拒绝请求不转发。
- 超时样例复用第一帧后停住直至总时限，断流且不发送 stop 或 [DONE]。已发头后不能改写 200 或追加 JSON。失败立即终止上下游，取消和背压超时同样处理。AWI 必须核对原始终止标记，不能仅凭 SDK 迭代结束、HTTP 200 或部分文字判成功。任一完成条件缺失即显示失败，不把部分文本作为完整回答入库。
- 沿用[登记与审计](../../lag/registry.mjs)。转发前写 pending，结束记录同一 requestId、已授权身份、路由、模型、是否转发、状态、结果和实际耗时。区分已发 HTTP 状态与流失败结果。仅采信合法非负整数 prompt_tokens、completion_tokens、total_tokens，缺失保留未知，已知输出超过请求上限即失败。不得记录正文、推理、凭据或原始错误。审计失败禁止报告成功。上游收口、审计处理和下游终止后释放占用。
