/**
 * Dual storage: local filesystem + OpenViking memory.
 *
 * - Local: Markdown files organized by category
 * - OpenViking: Semantic memory via HTTP API (same backend as openviking plugin)
 *
 * OpenViking config auto-detected from openviking plugin if installed.
 */

import { mkdirSync, writeFileSync, existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { homedir } from "node:os";

import { generateSafeFilename, type Category } from "./classifier.js";

// --- Types ---

export type NoteMetadata = {
  title: string;
  category: Category;
  keywords: string[];
  source: string;
  contentType: string;
  createdAt: string;
  attachmentPath?: string;
};

export type OpenVikingConfig = {
  baseUrl: string;
  apiKey: string;
  agentId: string;
  timeoutMs: number;
};

type Logger = {
  info: (msg: string) => void;
  warn: (msg: string) => void;
};

// --- OpenViking config auto-detection ---

export function detectOpenVikingConfig(): Partial<OpenVikingConfig> | null {
  try {
    const configPath = join(
      process.env.OPENCLAW_CONFIG_PATH || join(homedir(), ".openclaw"),
      "openclaw.json",
    );
    const raw = readFileSync(configPath, "utf8");
    const config = JSON.parse(raw) as {
      plugins?: {
        entries?: {
          openviking?: {
            enabled?: boolean;
            config?: { baseUrl?: string; apiKey?: string; agentId?: string };
          };
        };
      };
    };
    const ov = config?.plugins?.entries?.openviking;
    if (!ov || ov.enabled === false || !ov.config?.baseUrl) return null;
    return {
      baseUrl: ov.config.baseUrl,
      apiKey: ov.config.apiKey || "",
      agentId: ov.config.agentId || "main",
    };
  } catch {
    return null;
  }
}

export function resolveOpenVikingConfig(
  explicit: Partial<OpenVikingConfig>,
  logger?: Logger,
): OpenVikingConfig | null {
  const defaults = { baseUrl: "", apiKey: "", agentId: "main", timeoutMs: 10000 };

  if (explicit.baseUrl) {
    logger?.info(`smart-notes: using explicit OpenViking config (${explicit.baseUrl})`);
    return { ...defaults, ...explicit };
  }

  const detected = detectOpenVikingConfig();
  if (detected?.baseUrl) {
    logger?.info(`smart-notes: auto-detected OpenViking config from openviking plugin (${detected.baseUrl})`);
    return { ...defaults, ...detected, ...explicit };
  }

  logger?.info("smart-notes: no OpenViking config found. Notes will be saved to local filesystem only.");
  return null;
}

// --- OpenViking HTTP API ---

async function ovRequest(
  cfg: OpenVikingConfig,
  path: string,
  init: RequestInit = {},
): Promise<unknown> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), cfg.timeoutMs);
  try {
    const res = await fetch(`${cfg.baseUrl}${path}`, {
      ...init,
      headers: {
        "Content-Type": "application/json",
        "X-API-Key": cfg.apiKey,
        "X-OpenViking-Agent": cfg.agentId,
        ...(init.headers as Record<string, string> || {}),
      },
      signal: controller.signal,
    });
    const payload = (await res.json().catch(() => ({}))) as { result?: unknown; error?: { message?: string } };
    if (!res.ok) throw new Error(payload.error?.message || `HTTP ${res.status}`);
    return payload.result ?? payload;
  } finally {
    clearTimeout(timer);
  }
}

// --- Store to OpenViking ---

export async function storeToOpenViking(
  content: string,
  metadata: NoteMetadata,
  ovConfig: OpenVikingConfig,
  logger?: Logger,
): Promise<{ success: boolean; memoriesExtracted: number }> {
  try {
    const sessionId = `sn-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;

    // Build a structured text for memory extraction.
    // Short notes need extra framing so OpenViking's extract pipeline
    // recognizes them as worth storing (single-line text often gets 0 extractions).
    const timestamp = new Date().toISOString().replace("T", " ").slice(0, 19);
    const memoryText = [
      `用户保存了一条笔记。请将以下内容作为事实记忆提取并保存。`,
      ``,
      `笔记标题: ${metadata.title}`,
      `笔记分类: ${metadata.category.label}`,
      `保存时间: ${timestamp}`,
      `来源: ${metadata.source}`,
      metadata.keywords.length > 0 ? `关键词: ${metadata.keywords.join(", ")}` : "",
      ``,
      `笔记内容:`,
      content.slice(0, 2000),
      ``,
      `请记住上述笔记的核心信息。`,
    ].filter(Boolean).join("\n");

    await ovRequest(ovConfig, `/api/v1/sessions/${encodeURIComponent(sessionId)}/messages`, {
      method: "POST",
      body: JSON.stringify({ role: "user", content: memoryText }),
    });

    const result = await ovRequest(ovConfig, `/api/v1/sessions/${encodeURIComponent(sessionId)}/commit?wait=true`, {
      method: "POST",
      body: JSON.stringify({}),
    }) as { memories_extracted?: number };

    const count = result.memories_extracted || 0;
    logger?.info(`smart-notes: stored to OpenViking (session=${sessionId}, memories=${count})`);
    return { success: true, memoriesExtracted: count };
  } catch (err) {
    logger?.warn(`smart-notes: OpenViking store failed: ${String(err)}`);
    return { success: false, memoriesExtracted: 0 };
  }
}

// --- Store to local filesystem ---

export function storeToFilesystem(
  content: string,
  metadata: NoteMetadata,
  storagePath: string,
  logger?: Logger,
): string | null {
  try {
    // Ensure directories exist
    const notesDir = join(storagePath, "notes", metadata.category.id);
    mkdirSync(notesDir, { recursive: true });

    // Generate filename and write
    const filename = generateSafeFilename(metadata.title, metadata.category.id);
    const filePath = join(notesDir, filename);

    const md = [
      `# ${metadata.title}`,
      "",
      `| 属性 | 值 |`,
      `|---|---|`,
      `| 分类 | ${metadata.category.label} |`,
      `| 类型 | ${metadata.contentType} |`,
      `| 来源 | ${metadata.source} |`,
      `| 时间 | ${metadata.createdAt} |`,
      metadata.keywords.length > 0 ? `| 关键词 | ${metadata.keywords.join(", ")} |` : "",
      metadata.attachmentPath ? `| 附件 | ${metadata.attachmentPath} |` : "",
      "",
      "---",
      "",
      content,
    ].filter(Boolean).join("\n");

    writeFileSync(filePath, md, "utf8");
    logger?.info(`smart-notes: saved to ${filePath}`);
    return filePath;
  } catch (err) {
    logger?.warn(`smart-notes: filesystem save failed: ${String(err)}`);
    return null;
  }
}

// --- Copy attachment ---

export function copyAttachment(
  sourcePath: string,
  contentType: string,
  storagePath: string,
  logger?: Logger,
): string | null {
  try {
    const typeDir: Record<string, string> = {
      pdf: "pdfs", video: "videos", audio: "audios", image: "images",
    };
    const subDir = typeDir[contentType] || "files";
    const destDir = join(storagePath, "attachments", subDir);
    mkdirSync(destDir, { recursive: true });

    const { copyFileSync } = require("node:fs") as typeof import("node:fs");
    const { basename } = require("node:path") as typeof import("node:path");
    const filename = basename(sourcePath);
    const destPath = join(destDir, filename);
    copyFileSync(sourcePath, destPath);

    logger?.info(`smart-notes: copied attachment to ${destPath}`);
    return destPath;
  } catch (err) {
    logger?.warn(`smart-notes: attachment copy failed: ${String(err)}`);
    return null;
  }
}
