# Shadmin + AI Agent 集成方案

## 你的项目现状

```
shadmin/
├── Go 后端 (Gin + Ent ORM + Casbin RBAC)
│   ├── api/route/        ← Gin 路由
│   ├── api/controller/   ← 控制器
│   ├── domain/           ← 实体 + 接口
│   ├── usecase/          ← 业务逻辑
│   ├── repository/       ← 数据层
│   └── bootstrap/        ← 启动 + 配置
│
├── React 前端 (Vite + shadcn/ui + TanStack Router)
│   ├── features/chats/   ← 已有 Chat UI (假数据)
│   ├── features/system/  ← 系统管理
│   └── components/ui/    ← shadcn 组件库
│
└── 架构: Clean Architecture (Controller → Usecase → Repository)
```

**关键发现**: 你已经有一个 Chat UI (`features/chats/`)，目前用的假数据。
这是天然的 AI Agent 入口。

---

## 三个方案对比

### 方案 A: 直接集成 lite-agent (最快，1 天)

```
把现有的 lite-agent 作为独立进程运行
Go 后端通过 WebSocket/SSE 桥接
React Chat UI 连接后端

优点: 最快能跑，已有代码
缺点: 多一个 Node.js 进程，不够原生
```

### 方案 B: Go 原生 Agent (推荐，3-5 天)

```
用 Go 重写 agent-loop，直接嵌入 shadmin 后端
复用现有的 Clean Architecture 模式
React Chat UI 直接对话

优点: 纯 Go，一个二进制，融入现有架构
缺点: 需要写 Go 版工具系统
```

### 方案 C: React 前端 Agent (最轻，半天)

```
Agent 逻辑跑在浏览器
React 直接调 LLM API (通过后端代理)
不需要改后端

优点: 最轻量，前端独立
缺点: 工具能力受限 (浏览器不能跑 bash)
```

---

## 推荐: 方案 B — Go 原生 Agent

完美契合 shadmin 的 Clean Architecture:

```
新增模块:
shadmin/
├── domain/
│   └── agent.go          ← Agent 接口定义
├── usecase/
│   └── agent_usecase.go  ← Agent Loop 核心逻辑
├── api/controller/
│   └── agent_controller.go ← WebSocket/SSE 端点
├── api/route/
│   └── agent_routes.go   ← 路由注册
├── internal/
│   └── agent/
│       ├── loop.go       ← Agent 迭代循环
│       ├── tools.go      ← 工具定义 + 执行
│       ├── permission.go ← 权限确认
│       └── provider.go   ← 多模型适配
└── web/src/features/
    └── agent/            ← 替换假 chats → 真 AI 对话
```
