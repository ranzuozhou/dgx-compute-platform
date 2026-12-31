# SAG｜流式 API 支持 · 设计 V0.2

2026-12-30 · [Issue #13](https://github.com/ranzuozhou/dgx-compute-platform/issues/13) · V0.2 修订现场依赖和实测顺序，沿用 V0.1 的接口契约与 AC01–04 结论。参见[实施计划](PLAN.md)与[验收清单](ACCEPTANCE.md)。

## 责任与基线

[项目定义](../../docs/PROJECT.md)中的局域网 API 负责推理传输、模型身份、授权、限额和审计。沿用 [LAG 消费契约](../LAG-lan-api-governance/PLAN.md#消费契约)，仅补充同一短对话接口的增量响应。Local-Agent 的 AWI 负责 Agent、Web、记忆及 AG-UI 转换。排除第二套入口、公网、工具调用、公开推理、扩容、重试、新依赖及模型部署。

- 立项基线为 main 的 `770ca09b5919da2b75f937cd36e0fd83e2e935a2`。从 LAG 合入 `52b5044d42a48f907179009ddef605c976bfe063` 至该提交，lag 目录树均为 `60e8f3964e8e2b60f551f79dd2038823da0eb860`。当时网关拒绝 `stream=true`，聚合上游后返回 JSON。现役[请求校验](../../lag/contract.mjs)接受布尔开关，[网关](../../lag/gateway.mjs)按需增量发送文本。见[离线测试](../../lag/offline.test.mjs)与[现场传输结果](ACCEPTANCE.md#ac05-现场结果与限制)。
- [SCS 版本](../SCS-shared-compute-services/DESIGN.md)、[MSR](../MSR-model-service-replacement/DESIGN.md) 与[部署定义](../../deploy/compose.yaml)对应 NVIDIA Nemotron-3-Super-120B-A12B-NVFP4，revision `4f0cf9daaeb7a4d5e23f80a00e7ed15f0e03caf6`，vLLM `0.17.1+bd67d66a`，镜像 SHA-256 `447995cbb57e6c7cf792cab95e9852e5f62b5fb6d2f39e030fa4eda9a54eadb4`，super_v3 独立解析器 SHA-256 `f7fc71d1697ed79931787cf7485ee297365a41c3442cc1e05e6ebab43e0a39c1`。保留 qwen3_coder 配置，不开放工具。
- MSR 旧推理容器和旧专属网络已退役。SAG 仅切换网关，沿用唯一 DCP 同版推理实例。回退对象限原网关，未演练现场恢复。

**现场依赖。** V0.2 以实际运行独立性取代等待 LMR 原接口验收的前置条件。已核实网关、推理实例、模型、解析器、运行路径、证书与调用授权均不依赖 LMR 剩余资产。未操作旧资产，未据此判定 LMR 完成。

## AWI 消费契约与离线样例

请求、用量、限额与终态以 [LAG 现行消费契约](../LAG-lan-api-governance/PLAN.md#消费契约)为准。以下按 SOT #17 更新消费样例，SAG V0.2 的[验收记录](ACCEPTANCE.md)保留原结论。AWI 须独立核对自身超时、累计字节限制、取消与下一轮输入大小，应用接入另验。

以下合成请求省略输出长度和思考开关。样例仅在离线事件源使用，禁止用完整文本模拟增量。

```json
{"model":"nemotron-3-super","messages":[{"role":"user","content":"请回答你好"}],"stream":true}
```

成功响应为 200、`Content-Type: text/event-stream`（UTF-8）、`Cache-Control: no-store` 和 `X-Request-Id`。示例请求标识 mock-01。每个 data 事件后有一个空行。离线源依次发出前两帧，等待消费者确认可见后再送终态。

```text
data: {"id":"chatcmpl-mock-01","object":"chat.completion.chunk","created":1800000000,"model":"nemotron-3-super","choices":[{"index":0,"delta":{"content":"你"},"finish_reason":null}]}

data: {"id":"chatcmpl-mock-01","object":"chat.completion.chunk","created":1800000000,"model":"nemotron-3-super","choices":[{"index":0,"delta":{"content":"好"},"finish_reason":null}]}

data: {"id":"chatcmpl-mock-01","object":"chat.completion.chunk","created":1800000000,"model":"nemotron-3-super","choices":[{"index":0,"delta":{},"finish_reason":"stop"}]}

data: [DONE]

```

- 按 UTF-8 严格增量解码，处理 TCP 任意分片、跨字节字符、LF/CRLF 和同包多事件。按空行组装事件，多个 data 行按换行拼合。只重建样例字段。id 为 chatcmpl- 加请求标识，created 为开始时的 Unix 秒，模型和元数据全程一致。仅单一 index 0 文本，保留文本原有空白。上游纯角色、空增量和合法用量尾帧不计文本。禁止转发原始帧、推理、工具和内部字段。
在同一离线源分别检查三条路径。双增量是本样例的判据，不得人为拆字凑数。

1. **完成**　按顺序读完上例，确认正常 EOF 后提交“你好”。终帧和 `[DONE]` 可同时到达。
2. **截断**　保留前两个增量，用下方两项替换上例的终帧和 `[DONE]`，随后正常 EOF。显示“你好”并提示截断，可临时复制，不提交、不续写。
3. **失败**　仅发送第一帧后断流，或由消费者主动取消。不得补造终态、提交“你”或自动重发。检查网关结束上游并释放占用。

```text
data: {"id":"chatcmpl-mock-01","object":"chat.completion.chunk","created":1800000000,"model":"nemotron-3-super","choices":[{"index":0,"delta":{},"finish_reason":"length"}]}

data: [DONE]

```

按[流式响应](../LAG-lan-api-governance/PLAN.md#sag-流式响应)核对结果。网关在读取请求体前后核验授权，准入拒绝不转发。发头前应用错误保留 JSON 错误体 `{"error":{"code":"…"}}` 和请求标识，发头后区分 HTTP 状态与流结果。[登记与审计](../../lag/registry.mjs)在转发前记录 `pending`，结束时用同一请求标识核对授权身份、路由、模型、转发状态、结果、耗时和可用的用量。不得记录正文、推理、凭据或原始错误。
