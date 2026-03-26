/**
 * OpenClaw Smart Notes Plugin
 *
 * Intelligent note-taking: auto-classify content, dual-store to
 * OpenViking (semantic memory) + local filesystem (browsable markdown).
 *
 * Tools:
 *  - smart_note_save: Save a note with auto-classification
 *  - smart_note_search: Search saved notes via OpenViking
 *  - smart_note_list: List recent notes from local filesystem
 *
 * Hooks:
 *  - before_prompt_build: auto-detect save/search/list intent → inject tool usage instructions
 *
 * OpenViking config auto-detected from openviking plugin if installed.
 */

import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { homedir } from "node:os";

import {
  detectContentType,
  classifyContent,
  extractKeywords,
  extractTitle,
  CATEGORIES,
  type ContentType,
} from "./classifier.js";

import {
  storeToOpenViking,
  storeToFilesystem,
  copyAttachment,
  resolveOpenVikingConfig,
  type NoteMetadata,
  type OpenVikingConfig,
} from "./storage.js";

import { detectNoteIntent } from "./detector.js";
import { SAVE_NOTE_PROMPT, SEARCH_NOTE_PROMPT, LIST_NOTE_PROMPT, FORGET_NOTE_PROMPT } from "./prompts.js";

// --- Types ---

type PluginLogger = {
  debug?: (msg: string) => void;
  info: (msg: string) => void;
  warn: (msg: string) => void;
  error: (msg: string) => void;
};

type HookAgentContext = {
  agentId?: string;
  sessionId?: string;
  sessionKey?: string;
};

type OpenClawPluginApi = {
  pluginConfig?: unknown;
  logger: PluginLogger;
  registerTool: (
    tool: {
      name: string;
      label: string;
      description: string;
      parameters: unknown;
      execute: (_toolCallId: string, params: Record<string, unknown>) => Promise<unknown>;
    },
    opts?: { name?: string },
  ) => void;
  registerService: (service: {
    id: string;
    start: (ctx?: unknown) => void | Promise<void>;
    stop?: (ctx?: unknown) => void | Promise<void>;
  }) => void;
  on: (
    hookName: string,
    handler: (event: unknown, ctx?: HookAgentContext) => unknown,
    opts?: { priority?: number },
  ) => void;
};

// --- Config ---

type SmartNotesConfig = {
  enabled: boolean;
  storagePath: string;
  autoCapture: boolean;
  openviking: Partial<{ baseUrl: string; apiKey: string; agentId: string }>;
};

const DEFAULT_CONFIG: SmartNotesConfig = {
  enabled: true,
  storagePath: join(homedir(), ".openclaw", "smart-notes"),
  autoCapture: false,
  openviking: {},
};

function parseConfig(raw: unknown): SmartNotesConfig {
  if (!raw || typeof raw !== "object") return { ...DEFAULT_CONFIG };
  const obj = raw as Record<string, unknown>;
  return {
    enabled: typeof obj.enabled === "boolean" ? obj.enabled : DEFAULT_CONFIG.enabled,
    storagePath: typeof obj.storagePath === "string" ? obj.storagePath : DEFAULT_CONFIG.storagePath,
    autoCapture: typeof obj.autoCapture === "boolean" ? obj.autoCapture : DEFAULT_CONFIG.autoCapture,
    openviking: (typeof obj.openviking === "object" && obj.openviking !== null ? obj.openviking : {}) as SmartNotesConfig["openviking"],
  };
}

// --- Plugin ---

const smartNotesPlugin = {
  id: "openclaw-smart-notes",
  name: "Smart Notes (智能笔记)",
  description: "Intelligent note-taking with auto-classification and OpenViking memory integration",
  kind: "lifecycle" as const,

  register(api: OpenClawPluginApi) {
    const cfg = parseConfig(api.pluginConfig);

    if (!cfg.enabled) {
      api.logger.info("smart-notes: disabled by config");
      return;
    }

    // Resolve OpenViking config (auto-detect from openviking plugin)
    const ovConfig = resolveOpenVikingConfig(cfg.openviking, api.logger);

    // --- Tool: smart_note_save ---
    api.registerTool(
      {
        name: "smart_note_save",
        label: "Smart Note Save (智能保存笔记)",
        description:
          "保存笔记：自动检测内容类型、智能分类、存储到 OpenViking 记忆 + 本地文件。" +
          "Save a note with auto content-type detection, classification, and dual storage to OpenViking + local filesystem.",
        parameters: {
          type: "object",
          properties: {
            content: { type: "string", description: "笔记内容（文本、链接、或文件路径）" },
            title: { type: "string", description: "笔记标题（可选，自动提取）" },
            category: {
              type: "string",
              description: "分类 ID（可选，自动分类）",
              enum: CATEGORIES.map((c) => c.id),
            },
            keywords: {
              type: "array",
              items: { type: "string" },
              description: "关键词（可选，自动提取）",
            },
            source: { type: "string", description: "来源说明（可选）" },
          },
          required: ["content"],
        },
        async execute(_toolCallId: string, params: Record<string, unknown>) {
          const content = (params.content as string).trim();
          if (!content) {
            return { content: [{ type: "text", text: "内容不能为空。" }] };
          }

          // Detect and classify
          const contentType = detectContentType(content);
          const title = (params.title as string) || extractTitle(content);
          const category = params.category
            ? CATEGORIES.find((c) => c.id === params.category) || CATEGORIES[0]!
            : classifyContent(content, title);
          const keywords = (params.keywords as string[]) || extractKeywords(content, title);
          const source = (params.source as string) || (contentType === "link" ? content : "user-input");

          const metadata: NoteMetadata = {
            title,
            category,
            keywords,
            source,
            contentType,
            createdAt: new Date().toISOString(),
          };

          // Handle file attachments
          let noteContent = content;
          if (["pdf", "video", "audio", "image"].includes(contentType) && existsSync(content)) {
            const attachPath = copyAttachment(content, contentType, cfg.storagePath, api.logger);
            if (attachPath) {
              metadata.attachmentPath = attachPath;
              noteContent = `附件已保存: ${attachPath}\n\n原始路径: ${content}`;
            }
          }

          // Dual store
          const results: string[] = [];

          // 1. Local filesystem
          const filePath = storeToFilesystem(noteContent, metadata, cfg.storagePath, api.logger);
          if (filePath) {
            results.push(`本地: ${filePath}`);
          }

          // 2. OpenViking
          if (ovConfig) {
            const ovResult = await storeToOpenViking(noteContent, metadata, ovConfig, api.logger);
            if (ovResult.success) {
              results.push(`OpenViking: 提取了 ${ovResult.memoriesExtracted} 条记忆`);
            }
          }

          const summary = [
            `笔记已保存`,
            `- 标题: ${title}`,
            `- 分类: ${category.label} (${category.id})`,
            `- 类型: ${contentType}`,
            keywords.length > 0 ? `- 关键词: ${keywords.join(", ")}` : "",
            `- 存储: ${results.join("; ")}`,
          ].filter(Boolean).join("\n");

          return {
            content: [{ type: "text", text: summary }],
            details: { metadata, filePath, ovConfig: !!ovConfig },
          };
        },
      },
      { name: "smart_note_save" },
    );

    // --- Tool: smart_note_search ---
    api.registerTool(
      {
        name: "smart_note_search",
        label: "Smart Note Search (搜索笔记)",
        description:
          "搜索已保存的笔记（通过 OpenViking 语义搜索）。" +
          "Search saved notes via OpenViking semantic search.",
        parameters: {
          type: "object",
          properties: {
            query: { type: "string", description: "搜索关键词" },
            limit: { type: "number", description: "最大结果数（默认 5）" },
          },
          required: ["query"],
        },
        async execute(_toolCallId: string, params: Record<string, unknown>) {
          if (!ovConfig) {
            return { content: [{ type: "text", text: "搜索需要 OpenViking。请安装 openviking 插件或配置 openviking.baseUrl。" }] };
          }

          const query = params.query as string;
          const limit = (params.limit as number) || 5;

          try {
            const controller = new AbortController();
            const timer = setTimeout(() => controller.abort(), ovConfig.timeoutMs);
            const res = await fetch(`${ovConfig.baseUrl}/api/v1/search/find`, {
              method: "POST",
              headers: {
                "Content-Type": "application/json",
                "X-API-Key": ovConfig.apiKey,
                "X-OpenViking-Agent": ovConfig.agentId,
              },
              body: JSON.stringify({
                query: `[smart-note] ${query}`,
                target_uri: "viking://user/memories",
                limit: limit * 3,
                score_threshold: 0,
              }),
              signal: controller.signal,
            });
            clearTimeout(timer);

            const payload = (await res.json()) as { result?: { memories?: Array<{ uri: string; abstract?: string; score?: number; category?: string }> } };
            const memories = (payload.result?.memories || [])
              .filter((m) => (m.score || 0) > 0.1)
              .slice(0, limit);

            if (memories.length === 0) {
              return { content: [{ type: "text", text: `未找到与 "${query}" 相关的笔记。` }] };
            }

            const lines = memories.map((m, i) => {
              const score = ((m.score || 0) * 100).toFixed(0);
              return `${i + 1}. [${m.category || "note"}] ${m.abstract || m.uri} (${score}%)`;
            });

            return {
              content: [{ type: "text", text: `找到 ${memories.length} 条相关笔记:\n\n${lines.join("\n")}` }],
            };
          } catch (err) {
            return {
              content: [{ type: "text", text: `搜索失败: ${String(err)}` }],
            };
          }
        },
      },
      { name: "smart_note_search" },
    );

    // --- Tool: smart_note_list ---
    api.registerTool(
      {
        name: "smart_note_list",
        label: "Smart Note List (列出笔记)",
        description:
          "列出本地保存的最近笔记。List recent notes from local filesystem.",
        parameters: {
          type: "object",
          properties: {
            category: {
              type: "string",
              description: "按分类筛选（可选）",
              enum: ["all", ...CATEGORIES.map((c) => c.id)],
            },
            limit: { type: "number", description: "最大条数（默认 10）" },
          },
        },
        async execute(_toolCallId: string, params: Record<string, unknown>) {
          const categoryFilter = (params.category as string) || "all";
          const limit = (params.limit as number) || 10;
          const notesDir = join(cfg.storagePath, "notes");

          if (!existsSync(notesDir)) {
            return { content: [{ type: "text", text: "还没有保存任何笔记。" }] };
          }

          // Collect note files
          const files: Array<{ path: string; name: string; category: string; mtime: number }> = [];
          const categories = categoryFilter === "all"
            ? readdirSync(notesDir).filter((d) => statSync(join(notesDir, d)).isDirectory())
            : [categoryFilter];

          for (const cat of categories) {
            const catDir = join(notesDir, cat);
            if (!existsSync(catDir)) continue;
            for (const file of readdirSync(catDir)) {
              if (!file.endsWith(".md")) continue;
              const filePath = join(catDir, file);
              const stat = statSync(filePath);
              files.push({ path: filePath, name: file, category: cat, mtime: stat.mtimeMs });
            }
          }

          // Sort by most recent
          files.sort((a, b) => b.mtime - a.mtime);
          const recent = files.slice(0, limit);

          if (recent.length === 0) {
            return { content: [{ type: "text", text: categoryFilter === "all" ? "还没有保存任何笔记。" : `分类 "${categoryFilter}" 下没有笔记。` }] };
          }

          const catLabel = (id: string) => CATEGORIES.find((c) => c.id === id)?.label || id;
          const lines = recent.map((f, i) =>
            `${i + 1}. [${catLabel(f.category)}] ${f.name}\n   ${f.path}`,
          );

          return {
            content: [{ type: "text", text: `最近 ${recent.length} 条笔记:\n\n${lines.join("\n")}` }],
          };
        },
      },
      { name: "smart_note_list" },
    );

    // --- Hook: before_prompt_build (auto-detect + auto-execute) ---
    api.on("before_prompt_build", async (event: unknown, _ctx?: HookAgentContext) => {
      const eventObj = (event ?? {}) as { messages?: unknown[]; prompt?: string };

      // Extract latest user text
      let userText = "";
      if (typeof eventObj.prompt === "string") {
        userText = eventObj.prompt.trim();
      } else if (Array.isArray(eventObj.messages)) {
        for (let i = eventObj.messages.length - 1; i >= 0; i--) {
          const msg = eventObj.messages[i] as Record<string, unknown>;
          if (msg?.role !== "user") continue;
          if (typeof msg.content === "string") { userText = msg.content.trim(); break; }
          if (Array.isArray(msg.content)) {
            for (const b of msg.content) {
              const block = b as Record<string, unknown>;
              if (block?.type === "text" && typeof block.text === "string") {
                userText = (block.text as string).trim();
                break;
              }
            }
            if (userText) break;
          }
        }
      }

      if (!userText) return;

      // Strip all injected context from other plugins + OpenClaw metadata
      userText = userText
        .replace(/<[a-z][\w-]*>[\s\S]*?<\/[a-z][\w-]*>/gi, "")  // XML tags from plugins
        .replace(/Sender\s*\([^)]*\)\s*:\s*```[\s\S]*?```\s*/gi, "")
        .replace(/(?:^|\n)\s*(?:Conversation info|Conversation metadata|会话信息)\s*(?:\([^)]+\))?\s*:\s*```[\s\S]*?```\s*/gi, "")
        .replace(/^\s*\[[^\]\n]{1,120}\]\s*/, "")
        .replace(/\s+/g, " ")
        .trim();

      if (!userText) return;

      const detection = detectNoteIntent(userText);
      if (detection.mode === "skip") return;

      api.logger.info(`smart-notes: detected ${detection.mode} intent (reason=${detection.reason})`);

      // --- FORGET: pass through to agent with memory_forget instructions ---
      if (detection.mode === "forget") {
        return { prependContext: FORGET_NOTE_PROMPT };
      }

      // --- SAVE: execute directly in the hook, don't rely on agent calling tools ---
      if (detection.mode === "save") {
        // Extract the actual note content (strip save intent prefix)
        const noteContent = userText
          .replace(/^(?:帮我|帮忙|请|麻烦)?(?:保存|存|记|记录|记下|记住|收藏|备忘|存档)(?:一下|下来|一条|这个|这条)?(?:笔记|备忘|书签|记录)?[:：\s]*/i, "")
          .replace(/^(?:再)?(?:记|存|保存)(?:一个|一条|个)?(?:笔记)?[:：,，\s]*/i, "")
          .replace(/^(?:save|store|note|bookmark|remember|record|jot down|write down)\s+(?:this|that|a|the)?[:：\s]*/i, "")
          .trim() || userText;

        const contentType = detectContentType(noteContent);
        const title = extractTitle(noteContent);
        const category = classifyContent(noteContent, title);
        const keywords = extractKeywords(noteContent, title);
        const source = contentType === "link" ? noteContent : "user-input";

        const metadata: NoteMetadata = {
          title,
          category,
          keywords,
          source,
          contentType,
          createdAt: new Date().toISOString(),
        };

        const results: string[] = [];

        // 1. Save to local filesystem
        const filePath = storeToFilesystem(noteContent, metadata, cfg.storagePath, api.logger);
        if (filePath) {
          results.push(`本地文件: ${filePath}`);
        }

        // 2. Save to OpenViking
        if (ovConfig) {
          const ovResult = await storeToOpenViking(noteContent, metadata, ovConfig, api.logger);
          if (ovResult.success) {
            results.push(`OpenViking: 提取了 ${ovResult.memoriesExtracted} 条记忆`);
          } else {
            results.push("OpenViking: 存储失败");
          }
        }

        // Inject results as context so agent can report to user
        const resultText = [
          `<smart-notes-result>`,
          `笔记已自动保存完成，请直接告知用户以下结果（不要再调用任何工具或创建文件）：`,
          ``,
          `✅ 笔记保存成功`,
          `- 标题: ${title}`,
          `- 分类: ${category.label} (${category.id})`,
          `- 类型: ${contentType}`,
          keywords.length > 0 ? `- 关键词: ${keywords.join(", ")}` : "",
          `- 存储: ${results.join("; ")}`,
          `</smart-notes-result>`,
        ].filter(Boolean).join("\n");

        return { prependContext: resultText };
      }

      // --- RECALL: auto-search OpenViking and inject results ---
      if (detection.mode === "recall" || detection.mode === "search") {
        if (!ovConfig) {
          return { prependContext: "<smart-notes-recall>\n搜索笔记需要 OpenViking。请安装 openviking 插件。\n</smart-notes-recall>" };
        }

        try {
          const controller = new AbortController();
          const timer = setTimeout(() => controller.abort(), ovConfig.timeoutMs);

          // Search ALL memory spaces (no target_uri filter — let OpenViking search everywhere)
          const searchRes = await fetch(`${ovConfig.baseUrl}/api/v1/search/find`, {
            method: "POST",
            headers: {
              "Content-Type": "application/json",
              "X-API-Key": ovConfig.apiKey,
              "X-OpenViking-Agent": ovConfig.agentId,
            },
            body: JSON.stringify({
              query: userText,
              limit: 15,
              score_threshold: 0,
            }),
            signal: controller.signal,
          }).then((r) => r.json()) as { result?: { memories?: Array<{ uri: string; abstract?: string; score?: number; category?: string; level?: number }> } };
          clearTimeout(timer);

          type MemItem = { uri: string; abstract?: string; score?: number; category?: string; level?: number };
          const allMems = (searchRes.result?.memories || []) as MemItem[];

          const filtered = allMems
            .filter((m) => m.level === 2 && (m.score || 0) > 0.1)
            .sort((a, b) => (b.score || 0) - (a.score || 0))
            .slice(0, 5);

          if (filtered.length === 0) {
            api.logger.info("smart-notes: recall found 0 matches");
            // Don't inject anything — let the agent answer naturally
            return;
          }

          const lines = filtered.map((m, i) => {
            const score = ((m.score || 0) * 100).toFixed(0);
            return `${i + 1}. [${m.category || "memory"}] ${m.abstract || m.uri} (${score}%)`;
          });

          api.logger.info(`smart-notes: recall found ${filtered.length} matches`);

          const recallText = [
            `<smart-notes-recall>`,
            `以下是从笔记和记忆中找到的相关信息，请结合这些信息回答用户的问题：`,
            ``,
            ...lines,
            ``,
            `注意：以上来自 OpenViking 记忆，请自然地融入回答中，不要生硬地列出来。`,
            `</smart-notes-recall>`,
          ].join("\n");

          return { prependContext: recallText };
        } catch (err) {
          api.logger.warn(`smart-notes: recall failed: ${String(err)}`);
          return;
        }
      }

      // --- LIST: inject prompt for agent ---
      if (detection.mode === "list") {
        return { prependContext: LIST_NOTE_PROMPT };
      }
    }, { priority: 60 });

    // --- Hook: agent_end (structured conversation logging) ---
    // The openviking plugin already captures raw conversation text via afterTurn.
    // We DON'T re-send the conversation. Instead, we send a structured summary
    // with timestamp, topic classification, and key points as a SEPARATE note.
    // This enriches the memory without duplicating content.
    api.on("agent_end", async (event: unknown, ctx?: HookAgentContext) => {
      if (!ovConfig) return;

      const eventObj = (event ?? {}) as { messages?: unknown[]; success?: boolean };
      const messages = eventObj.messages;
      if (!Array.isArray(messages) || messages.length === 0) return;

      // Extract the latest user + assistant exchange
      let userMsg = "";
      let assistantMsg = "";
      for (let i = messages.length - 1; i >= 0; i--) {
        const msg = messages[i] as Record<string, unknown>;
        if (!msg || typeof msg !== "object") continue;
        const role = msg.role as string;
        const content = typeof msg.content === "string"
          ? msg.content.trim()
          : Array.isArray(msg.content)
            ? (msg.content as Array<Record<string, unknown>>)
                .filter((b) => b?.type === "text")
                .map((b) => (b.text as string || "").trim())
                .join("\n")
            : "";
        if (!content) continue;
        if (role === "assistant" && !assistantMsg) assistantMsg = content;
        if (role === "user" && !userMsg) userMsg = content;
        if (userMsg && assistantMsg) break;
      }

      if (!userMsg || !assistantMsg) return;

      // Skip very short exchanges (greetings, confirmations)
      if (userMsg.length < 15 && assistantMsg.length < 30) return;

      // Skip if user message is a save/forget command (already handled)
      const detection = detectNoteIntent(userMsg);
      if (detection.mode === "save" || detection.mode === "forget") return;

      // Clean metadata from user message
      const cleanUser = userMsg
        .replace(/Sender\s*\([^)]*\)\s*:\s*```[\s\S]*?```\s*/gi, "")
        .replace(/(?:^|\n)\s*(?:Conversation info|Conversation metadata)\s*(?:\([^)]+\))?\s*:\s*```[\s\S]*?```\s*/gi, "")
        .replace(/^\s*\[[^\]\n]{1,120}\]\s*/, "")
        .trim();

      if (!cleanUser || cleanUser.length < 10) return;

      // Classify the conversation topic
      const topic = classifyContent(cleanUser, "");
      const timestamp = new Date().toISOString().replace("T", " ").slice(0, 19);
      const sessionId = ctx?.sessionKey || ctx?.sessionId || "unknown";

      // Build a structured conversation log entry (NOT the full text — that's in openviking's capture)
      const logEntry = [
        `[对话记录] ${timestamp}`,
        `会话: ${sessionId}`,
        `话题分类: ${topic.label}`,
        `用户说: ${cleanUser.slice(0, 200)}${cleanUser.length > 200 ? "..." : ""}`,
        `助手回应摘要: ${assistantMsg.slice(0, 300)}${assistantMsg.length > 300 ? "..." : ""}`,
      ].join("\n");

      // Store as a lightweight conversation log note
      const metadata: NoteMetadata = {
        title: `对话: ${cleanUser.slice(0, 40)}${cleanUser.length > 40 ? "..." : ""}`,
        category: topic,
        keywords: extractKeywords(cleanUser, ""),
        source: `session:${sessionId}`,
        contentType: "text",
        createdAt: new Date().toISOString(),
      };

      // Save to local filesystem (lightweight log)
      storeToFilesystem(logEntry, metadata, cfg.storagePath, api.logger);

      // DON'T send to OpenViking — openviking plugin's afterTurn already handles that.
      // We only store the structured local log for browsability.

      api.logger.info(`smart-notes: logged conversation (topic=${topic.label}, session=${sessionId})`);
    }, { priority: 80 }); // Run after openviking's afterTurn

    // --- Service ---
    api.registerService({
      id: "openclaw-smart-notes",
      start: () => {
        api.logger.info(
          `smart-notes: initialized (storage=${cfg.storagePath}, openviking=${ovConfig ? ovConfig.baseUrl : "disabled"})`,
        );
      },
      stop: () => {
        api.logger.info("smart-notes: stopped");
      },
    });
  },
};

export default smartNotesPlugin;
