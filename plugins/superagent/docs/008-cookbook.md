# 008 Cookbook

## 修改任务行为

从 src/app/tasks.ts 的持久化状态与命令开始。task-api.ts 负责认证后输入，task-model.ts 定义记录和视图，task-tools.ts 提供聊天创建任务工具。修改字段必须同步 UI、模型工具、API 校验、迁移与 tests/tasks.spec.ts。

## 修改目录准备

Router 工具 orchestrator_prepare_task 接收 task_id、generation、execution_mode 和 execution_reason。目录创建在 executor/local-directory.ts，通过回调持久化分支及 base commit。准备完成前检查任务代次与取消状态，Session 创建失败保留可重试错误。

## 修改会话界面

src/client/index.tsx 注册看板与原生会话操作插槽，tasks.tsx 渲染任务控制。通过 DSH workspace.open 打开绑定 Session。不要新增独立聊天实现，也不要用会话名代替持久化 task/ticket/Session 映射。

## 验证

先 typecheck，再任务、迁移、真实 Git 目录与运行恢复测试。渲染检查使用真实 DSH 测试实例；使用真实模型确认 Router 选择和 Worker 执行。单元夹具只能证明状态机行为。部署仅重启指定 profile 对应实例。

### 界面点击落点

改布局、加行、动定位之后，另跑一次落点检查：

```sh
TOKEN=$(journalctl -u dsh-superagent-test | grep "dsh web: http" | tail -1 | grep -oE 'token=[A-Za-z0-9_-]+' | cut -d= -f2)
node scripts/check-hit-targets.mjs --url http://127.0.0.1:8081 --token "$TOKEN"
```

它逐个点每个可点控件的中心点，命中必须是它自己，并遍历 `--tabs` 指定的所有页签。查的是「DOM 正确、样式合法、但屏幕上点不到」这一整类问题：类型检查、单测、截图都看不出来，只有真实点击会走错。

已知的具体案例：`.dt-open::after { inset: 0 }` 把整行做成热区，靠最近的定位祖先收口。某一行漏了 `position: relative`，热区一路找到面板容器，撑成盖住半屏的透明层，把侧栏按钮和同一行右侧的动作全挡住了。同一行的侧边动作还要 `position: relative; z-index: 1` 才在热区之上。

脚本会主动跳过两类误报：被滚动容器裁到视口外的元素，以及侧栏里宿主自己的会话行遮挡——后者不是本插件的层。
