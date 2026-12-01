# @yf-river/dsh-lens

上下文洞察与费用计量合一的 DeepSeek Harness 插件：保留 [dsh-context](https://github.com/bowenliang123/dsh-context) 的全部上下文分析能力，同时内置 [dsh-cost-meter](https://github.com/Han-1413141/dsh-cost-meter) 的费用采集与展示。

两个上游插件各自持有一套价格表和 UI 入口，同装会看到两份金额；本插件把它们装配成单一 Loader 行，费用只从一处出。

## 来自 dsh-context

| 入口 | 内容 |
| --- | --- |
| 上下文洞察页面 | 一级侧边栏面板：KPI 栏、7 天用量图、活动热力图、组成环形图、会话卡片，可筛选并跳转 |
| Context 标签页 | 上下文统计、组成、逐请求趋势、事件、文件活动与命令执行 |
| Fleet 标签页 | 当前 Agent、父级与全部子 Agent 的实时卡片 |
| Context 面板 | 同一仪表板作为右侧边栏标签页 |
| `/context` 命令 | 居中的上下文组成弹窗与上下文浏览器 |
| 偏好设置卡片 | 面板入口、洞察时间范围、趋势与排序默认值、系统提示前后缀 |

## 来自 dsh-cost-meter

| 入口 | 内容 |
| --- | --- |
| 会话下方常驻条 | 本会话费用、缓存命中率、输入/缓存/输出分桶 |
| 侧栏底部 | 今日费用、官方余额、峰谷计价进度与切换提醒 |
| 轮次费用 | 每轮对话下方的费用徽章 |
| 费用设置页 | 模型定价、官方价表同步、额度查询、显示选项、历史记录 |

## 融合处

上下文洞察页的每张会话卡片，费用改为读取 cost-meter 账本，而不是 dsh-context 自带的 models.dev 价表。后者对未知模型留空（显示 `—`），账本则为每次观测到的调用计费，含套餐与包装渠道。

侧栏的官方余额行需要账户凭证：测试 home（`DSH_HOME` 独立）没有 `llm-deepseek/files-v3.json` 的登录态，余额行处于 `status: off` 并显示“未配置”提示，今日费用与峰谷进度条不受影响。

## 安装

```sh
dsh plugin --profile <profile> add /path/to/dsh-lens
```

以 `link:` 方式装入时，profile 的 `node_modules` 指向本包目录，改动源码后重新构建即可生效：

```sh
pnpm install
pnpm run build
```

## 切换到本插件

profile 里必须只留本插件一行：两个上游插件同时启用会注册相同的插槽与同一个 remote 命名空间。

```sh
# 试运行：只打印将发生的变更
scripts/switch-profile.sh /root/.dsh/profiles/web --dry-run

# 实际切换（先备份 package.json 与 pnpm-lock.yaml，再改写并安装）
scripts/switch-profile.sh /root/.dsh/profiles/web
```

切换后重启服务该 profile 的 DSH 进程。回滚用备份时间戳：

```sh
scripts/rollback-profile.sh /root/.dsh/profiles/web <备份时间戳>
```

## 结构

```
src/host/          上下文能力宿主半边（来自 dsh-context）
src/client/        上下文能力浏览器半边；meterCost.ts 提供账本读取
src/lens-meter.ts  以子插件挂载 cost-meter 宿主半边并注册其 Typert 清单
src/meter-client/  cost-meter 浏览器半边，作为包内分片按需加载
vendor/dsh-cost-meter*/  cost-meter 源码与构建产物
```

## 上游

- 上下文能力：[dsh-context](https://github.com/bowenliang123/dsh-context)，Apache-2.0
- 费用能力：[dsh-cost-meter](https://github.com/Han-1413141/dsh-cost-meter)，MIT

cost-meter 的余额与币种能力迭代频繁，升级时需同步 `vendor/dsh-cost-meter` 与 `src/meter-client`，而非直接升依赖版本。
