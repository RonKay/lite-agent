# lite-agent

一个从 Claude Code 架构提炼的最小可用 AI 编程智能体。单文件，~250 行，支持任意 OpenAI 兼容模型。

## 快速开始

```bash
cd /home/pi5/workspace/lite-agent
npm install
```

配置你的模型 (选一个):

```bash
# OpenAI
export AGENT_API_KEY=sk-...
export AGENT_MODEL=gpt-4o

# DeepSeek
export AGENT_BASE_URL=https://api.deepseek.com/v1
export AGENT_API_KEY=sk-...
export AGENT_MODEL=deepseek-chat

# Ollama (本地免费)
export AGENT_BASE_URL=http://localhost:11434/v1
export AGENT_API_KEY=ollama
export AGENT_MODEL=qwen2.5:32b

# 硅基流动 SiliconFlow
export AGENT_BASE_URL=https://api.siliconflow.cn/v1
export AGENT_API_KEY=sk-...
export AGENT_MODEL=Qwen/Qwen2.5-Coder-32B-Instruct

# 其他任何 OpenAI 兼容 API
export AGENT_BASE_URL=https://your-api.com/v1
export AGENT_API_KEY=your-key
export AGENT_MODEL=your-model
```

运行:

```bash
# 交互模式
npx tsx agent.ts

# 单次执行
npx tsx agent.ts "帮我分析这个项目的结构"
npx tsx agent.ts "给这个项目写个 README"
npx tsx agent.ts "修复 src/main.ts 里的 bug"
```

## 内置工具

| 工具 | 用途 |
|------|------|
| `bash` | 执行 shell 命令 |
| `file_read` | 读取文件 (行号标注) |
| `file_write` | 创建/覆写文件 |
| `file_edit` | 精准编辑 (search & replace) |

## 项目指令

在项目根目录放一个 `AGENT.md`，智能体会自动读取:

```markdown
# My Project
- Build: npm run build
- Test: npm test
- 用 TypeScript，不要用 any
```

## 架构

```
用户输入 → LLM (with tools) → 文字输出 / 工具调用
                                    ↓
                              执行工具 → 结果回传 → 再调 LLM
                                    ↓
                              没有工具调用 → 结束
```

就是这么简单。从 Claude Code 的 QueryEngine 提炼出来的核心循环。
