/**
 * lite-agent — 一个最小可用的 AI 编程智能体
 *
 * 使用 OpenAI 兼容接口，支持:
 *   - OpenAI (gpt-4o, etc.)
 *   - Anthropic (claude-sonnet-4-20250514 via proxy)
 *   - DeepSeek (deepseek-chat, deepseek-coder)
 *   - Ollama (本地模型)
 *   - 任何 OpenAI 兼容 API
 *
 * 用法:
 *   # 配置 .env 后
 *   npx tsx agent.ts "帮我看看这个项目结构"
 *   npx tsx agent.ts   # 交互模式
 */

import OpenAI from "openai";
import { execSync, exec } from "child_process";
import { readFileSync, writeFileSync, existsSync, mkdirSync } from "fs";
import { resolve, dirname, relative } from "path";
import { createInterface } from "readline/promises";
import { stdin, stdout } from "process";

// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
// 配置 — 改这里适配你的模型
// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━

const CONFIG = {
  // OpenAI 兼容接口地址
  baseURL: process.env.AGENT_BASE_URL || "https://api.openai.com/v1",
  apiKey: process.env.AGENT_API_KEY || process.env.OPENAI_API_KEY || "sk-placeholder",
  model: process.env.AGENT_MODEL || "gpt-4o",

  // 安全限制
  maxTurns: 30,        // 最多迭代轮次
  maxOutputChars: 80000, // 工具输出最大字符数
  bashTimeout: 30000,  // bash 超时 (ms)
  projectRoot: process.cwd(),
};

// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
// 工具定义
// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━

const TOOLS: OpenAI.ChatCompletionTool[] = [
  {
    type: "function",
    function: {
      name: "bash",
      description:
        "Execute a bash command. Use for: running tests, git operations, installing packages, searching. Do NOT use for reading/writing single files — use file_read/file_write.",
      parameters: {
        type: "object",
        properties: {
          command: { type: "string", description: "Command to execute" },
        },
        required: ["command"],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "file_read",
      description:
        "Read file contents. Returns line-numbered output. Use this before editing a file.",
      parameters: {
        type: "object",
        properties: {
          path: { type: "string", description: "File path (relative or absolute)" },
          offset: { type: "number", description: "Start line (1-indexed, default 1)" },
          limit: { type: "number", description: "Max lines to read" },
        },
        required: ["path"],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "file_write",
      description:
        "Create or overwrite a file. Automatically creates parent directories.",
      parameters: {
        type: "object",
        properties: {
          path: { type: "string", description: "File path" },
          content: { type: "string", description: "File content" },
        },
        required: ["path", "content"],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "file_edit",
      description:
        "Edit a file by replacing an exact text match. old_text must match uniquely in the file.",
      parameters: {
        type: "object",
        properties: {
          path: { type: "string", description: "File path" },
          old_text: { type: "string", description: "Exact text to find" },
          new_text: { type: "string", description: "Replacement text" },
        },
        required: ["path", "old_text", "new_text"],
      },
    },
  },
];

// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
// 工具执行
// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━

function truncate(text: string, max: number): string {
  if (text.length <= max) return text;
  return text.slice(-max) + `\n... [truncated, showing last ${max} chars]`;
}

// 危险命令模式
const DANGEROUS_PATTERNS = ["rm -rf /", "rm -rf ~", "rm -rf *", "mkfs", "> /dev/sd", ":(){ :|:& };:", "dd if=", "chmod -R 777 /", "sudo rm"];

async function confirmDangerous(cmd: string): Promise<boolean> {
  const rl = createInterface({ input: stdin, output: stdout });
  console.log(`\x1b[31m⚠️  危险命令检测:\x1b[0m \x1b[33m${cmd}\x1b[0m`);
  const answer = await rl.question(`\x1b[31m   允许执行? [y/N] \x1b[0m`);
  rl.close();
  return answer.trim().toLowerCase() === "y";
}

async function executeTool(name: string, args: Record<string, any>): Promise<string> {
  try {
    switch (name) {
      case "bash": {
        const cmd = args.command as string;
        // 危险命令 → 询问用户
        if (DANGEROUS_PATTERNS.some((d) => cmd.includes(d))) {
          const allowed = await confirmDangerous(cmd);
          if (!allowed) return `⛔ User denied: ${cmd}`;
        }
        try {
          const output = execSync(cmd, {
            timeout: CONFIG.bashTimeout,
            maxBuffer: 2 * 1024 * 1024,
            cwd: CONFIG.projectRoot,
            encoding: "utf-8",
            stdio: ["pipe", "pipe", "pipe"],
          });
          return truncate(output || "(no output)", CONFIG.maxOutputChars);
        } catch (e: any) {
          const stderr = e.stderr ? `\nSTDERR: ${e.stderr}` : "";
          const stdout = e.stdout ? `\nSTDOUT: ${e.stdout}` : "";
          return truncate(
            `Exit code: ${e.status ?? "unknown"}${stdout}${stderr}`,
            CONFIG.maxOutputChars,
          );
        }
      }

      case "file_read": {
        const fullPath = resolve(args.path);
        if (!existsSync(fullPath)) return `Error: file not found: ${args.path}`;
        const content = readFileSync(fullPath, "utf-8");
        const lines = content.split("\n");
        const start = Math.max(0, (args.offset ?? 1) - 1);
        const end = args.limit ? start + args.limit : lines.length;
        const slice = lines.slice(start, end);
        const numbered = slice.map((l, i) => `${start + i + 1} | ${l}`).join("\n");
        const header = `${args.path} (${lines.length} lines)`;
        return `${header}\n${"─".repeat(40)}\n${numbered}`;
      }

      case "file_write": {
        const fullPath = resolve(args.path);
        mkdirSync(dirname(fullPath), { recursive: true });
        writeFileSync(fullPath, args.content, "utf-8");
        return `✅ Wrote ${args.content.length} chars to ${args.path}`;
      }

      case "file_edit": {
        const fullPath = resolve(args.path);
        if (!existsSync(fullPath)) return `Error: file not found: ${args.path}`;
        const content = readFileSync(fullPath, "utf-8");
        const count = content.split(args.old_text).length - 1;
        if (count === 0) return `Error: old_text not found in ${args.path}`;
        if (count > 1) return `Error: old_text found ${count} times, must be unique. Add more context.`;
        writeFileSync(fullPath, content.replace(args.old_text, args.new_text), "utf-8");
        return `✅ Edited ${args.path}`;
      }

      default:
        return `Error: unknown tool "${name}"`;
    }
  } catch (e: any) {
    return `Error: ${e.message}`;
  }
}

// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
// System Prompt
// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━

function buildSystemPrompt(): string {
  // 读取项目级指令 (如有)
  let projectCtx = "";
  for (const name of ["AGENT.md", "CLAUDE.md", "CURSOR.md"]) {
    const p = resolve(CONFIG.projectRoot, name);
    if (existsSync(p)) {
      projectCtx = `\n\n# Project Instructions (${name})\n${readFileSync(p, "utf-8")}`;
      break;
    }
  }

  return `You are a coding agent. You help users with software engineering tasks.

# Tools
- file_read: Read files. Always read before editing.
- file_write: Create or overwrite files.
- file_edit: Search-and-replace edit. old_text must match exactly and uniquely.
- bash: Run shell commands. Use for tests, git, builds, searching.

Prefer file_read/file_write/file_edit over bash for file operations.

# Rules
- Read existing code before modifying it.
- Make minimal changes — don't add unasked features or refactor unrelated code.
- Verify your work: run the test, check output. If you can't verify, say so.
- Report results honestly. Don't claim success when tests fail.
- For destructive or hard-to-reverse actions, confirm with the user first.

# Environment
- CWD: ${CONFIG.projectRoot}
- Platform: ${process.platform} ${process.arch}
- Date: ${new Date().toISOString().split("T")[0]}
- Context is unlimited (auto-summarized when long).${projectCtx}`;
}

// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
// Agent Loop — 核心
// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━

const client = new OpenAI({
  baseURL: CONFIG.baseURL,
  apiKey: CONFIG.apiKey,
});

type Msg = OpenAI.ChatCompletionMessageParam;

async function agentRun(messages: Msg[]): Promise<void> {
  for (let turn = 0; turn < CONFIG.maxTurns; turn++) {
    // 调用 LLM
    const res = await client.chat.completions.create({
      model: CONFIG.model,
      messages,
      tools: TOOLS,
      temperature: 0,
    });

    const choice = res.choices[0];
    if (!choice) break;

    const msg = choice.message;
    messages.push(msg as Msg);

    // 输出文本
    if (msg.content) {
      console.log(`\n${msg.content}`);
    }

    // 没有工具调用 → 结束
    if (!msg.tool_calls || msg.tool_calls.length === 0) break;

    // 执行工具调用
    for (const tc of msg.tool_calls) {
      const fn = tc.function;
      let args: Record<string, any> = {};
      try {
        args = JSON.parse(fn.arguments);
      } catch {
        args = {};
      }

      // 打印工具调用
      const summary =
        fn.name === "bash"
          ? args.command?.slice(0, 100)
          : fn.name === "file_read"
            ? args.path
            : fn.name === "file_write"
              ? args.path
              : fn.name === "file_edit"
                ? args.path
                : JSON.stringify(args).slice(0, 80);
      console.log(`\n\x1b[36m🔧 ${fn.name}\x1b[0m \x1b[90m${summary}\x1b[0m`);

      // 执行
      const result = await executeTool(fn.name, args);

      // 打印结果摘要
      const firstLine = result.split("\n")[0].slice(0, 120);
      console.log(`\x1b[32m   ✓\x1b[0m \x1b[90m${firstLine}\x1b[0m`);

      // 结果回传
      messages.push({
        role: "tool",
        tool_call_id: tc.id,
        content: result,
      });
    }
  }
}

// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
// API 配置帮助
// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━

function printApiHelp(e: any) {
  const msg = e?.message ?? "";
  if (msg.includes("401") || msg.includes("API key") || msg.includes("auth") || msg.includes("ECONNREFUSED")) {
    console.log(`\x1b[90m
💡 配置你的 API (选一个):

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

  # OpenRouter (聚合多模型)
  export AGENT_BASE_URL=https://openrouter.ai/api/v1
  export AGENT_API_KEY=sk-or-...
  export AGENT_MODEL=anthropic/claude-sonnet-4
\x1b[0m`);
  }
}

// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
// 入口
// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━

async function main() {
  const systemPrompt = buildSystemPrompt();
  const messages: Msg[] = [{ role: "system", content: systemPrompt }];

  // 命令行参数作为初始 prompt
  const initialPrompt = process.argv.slice(2).join(" ");

  if (initialPrompt) {
    // 单次模式
    console.log(`\x1b[33m> ${initialPrompt}\x1b[0m`);
    messages.push({ role: "user", content: initialPrompt });
    try {
      await agentRun(messages);
    } catch (e: any) {
      console.error(`\x1b[31m❌ ${e.message}\x1b[0m`);
      printApiHelp(e);
    }
  } else {
    // REPL 模式
    console.log("\x1b[34m🤖 lite-agent\x1b[0m");
    console.log(`\x1b[90m   Model: ${CONFIG.model}\x1b[0m`);
    console.log(`\x1b[90m   Base:  ${CONFIG.baseURL}\x1b[0m`);
    console.log(`\x1b[90m   CWD:   ${CONFIG.projectRoot}\x1b[0m`);
    console.log(`\x1b[90m   Type /quit to exit, /clear to reset\x1b[0m\n`);

    const rl = createInterface({ input: stdin, output: stdout });

    while (true) {
      let input: string;
      try {
        input = await rl.question("\x1b[33m> \x1b[0m");
      } catch {
        break; // EOF
      }

      if (!input.trim()) continue;
      if (input === "/quit" || input === "/exit") break;
      if (input === "/clear") {
        messages.length = 1; // keep system prompt
        console.log("\x1b[90mContext cleared.\x1b[0m");
        continue;
      }

      messages.push({ role: "user", content: input });

      try {
        await agentRun(messages);
      } catch (e: any) {
        console.error(`\x1b[31m❌ ${e.message}\x1b[0m`);
        printApiHelp(e);
      }
    }

    rl.close();
  }
}

main().catch(console.error);
