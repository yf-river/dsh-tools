# TokenLink 搜索与决策插件

## 用途

通过腾讯内部 TokenLink 网关提供两类能力：用 OpenAI Responses API 的服务端 `web_search` 做网页搜索；用 Hy-Decision 系列决策模型的 System One 接口做快速分类、路由和评分。

## 安装

```sh
dsh plugin --profile web add link:/data/ida/dsh-plugin/dsh-tools/plugins/dsh-tokenlink-search
```

在 profile 的 `dsh.profile.bundles` 中加入 `@yf-river/dsh-tokenlink-search`，并设置 `TOKENLINK_API_KEY`（可放在 `$DSH_HOME/.env`）。

## 使用

插件注册搜索提供方 `tokenlink` 和模型工具 `tokenlink_decision`。工具参数：

- `model`：`Hy-Decision-Lite`、`Hy-Decision-Flash` 或 `Hy-Decision-Pro`（默认）。
- `state`：待评估的文本或结构化 JSON，支持图像输入字段。
- `questions`：命名问题表。每项 `type` 为 `noul`（是否概率）、`choice`（选项概率与置信度）或 `score`（有序档位加权分），并带 `instructions`；`choice`/`score` 还需要 `criteria`。

请求发往 `POST https://tokenlink.woa.com/openapi/v1/systemone`，返回值是类型化答案，不是生成文本。三个决策模型收费并占用个人额度；调用日志以 `tokenlink/decision-usage` 写入日志，配置 `usageLogPath` 后同时落盘。
