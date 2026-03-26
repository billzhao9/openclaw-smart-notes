/**
 * Smart content classifier.
 *
 * Detects content type and auto-classifies into categories.
 * Category names use safe filesystem characters (no slashes).
 */

// --- Content type detection ---

export type ContentType = "link" | "pdf" | "video" | "audio" | "image" | "code" | "text";

const LINK_RE = /^https?:\/\//i;
const FILE_EXT_MAP: Record<string, ContentType> = {
  ".pdf": "pdf",
  ".mp4": "video", ".avi": "video", ".mov": "video", ".mkv": "video", ".webm": "video",
  ".mp3": "audio", ".wav": "audio", ".ogg": "audio", ".flac": "audio", ".m4a": "audio",
  ".jpg": "image", ".jpeg": "image", ".png": "image", ".gif": "image", ".webp": "image", ".svg": "image",
  ".js": "code", ".ts": "code", ".py": "code", ".go": "code", ".rs": "code",
  ".java": "code", ".c": "code", ".cpp": "code", ".rb": "code", ".sh": "code",
};

export function detectContentType(input: string): ContentType {
  const trimmed = input.trim();

  if (LINK_RE.test(trimmed)) return "link";

  // Check file extension
  const dotIndex = trimmed.lastIndexOf(".");
  if (dotIndex > 0) {
    const ext = trimmed.slice(dotIndex).toLowerCase();
    if (FILE_EXT_MAP[ext]) return FILE_EXT_MAP[ext]!;
  }

  // Check if it looks like code
  if (/^(import |from |const |let |var |function |class |def |package |#include)/m.test(trimmed)) {
    return "code";
  }

  return "text";
}

// --- Category classification ---
// Category names are filesystem-safe (no slashes, no special chars)

export type Category = {
  id: string;      // Filesystem-safe id: "notes", "tutorials", etc.
  label: string;   // Display label: "心得笔记", "教程指南", etc.
  keywords: string[];
};

export const CATEGORIES: Category[] = [
  { id: "notes",      label: "心得笔记", keywords: ["心得", "笔记", "总结", "思考", "感悟", "反思", "日记", "journal", "note", "thought"] },
  { id: "links",      label: "网站链接", keywords: ["链接", "网址", "网页", "blog", "article", "post", "website"] },
  { id: "tutorials",  label: "教程指南", keywords: ["教程", "指南", "how to", "guide", "tutorial", "step by step", "入门"] },
  { id: "papers",     label: "学术论文", keywords: ["论文", "研究", "学术", "paper", "research", "study", "arxiv"] },
  { id: "docs",       label: "技术文档", keywords: ["文档", "api", "sdk", "documentation", "reference", "spec", "规范"] },
  { id: "videos",     label: "视频教程", keywords: ["视频", "教学", "video", "youtube", "bilibili", "b站"] },
  { id: "code",       label: "代码示例", keywords: ["代码", "示例", "demo", "code", "snippet", "example", "github"] },
  { id: "images",     label: "图片图表", keywords: ["图片", "图表", "截图", "photo", "image", "diagram", "chart"] },
  { id: "audio",      label: "音频播客", keywords: ["音频", "播客", "音乐", "audio", "podcast", "music"] },
  { id: "bookmarks",  label: "收藏书签", keywords: ["收藏", "书签", "bookmark", "save", "later", "稍后"] },
];

export function classifyContent(content: string, title: string): Category {
  const text = `${title} ${content}`.toLowerCase();

  // Score each category by keyword matches
  let bestScore = 0;
  let bestCategory = CATEGORIES[0]!; // default: notes

  for (const cat of CATEGORIES) {
    let score = 0;
    for (const kw of cat.keywords) {
      if (text.includes(kw.toLowerCase())) {
        score += 1;
      }
    }
    if (score > bestScore) {
      bestScore = score;
      bestCategory = cat;
    }
  }

  return bestCategory;
}

// --- Keyword extraction ---

const TECH_KEYWORDS = [
  "vr", "ar", "ai", "机器学习", "深度学习", "编程", "开发", "设计",
  "用户体验", "ux", "ui", "前端", "后端", "数据库", "api", "cloud",
  "docker", "kubernetes", "react", "vue", "python", "typescript",
  "openclaw", "openviking", "claude", "gpt", "llm",
];

export function extractKeywords(content: string, title: string, maxCount = 5): string[] {
  const text = `${title} ${content}`.toLowerCase();
  const found: string[] = [];

  // Check category keywords
  for (const cat of CATEGORIES) {
    for (const kw of cat.keywords) {
      if (text.includes(kw.toLowerCase()) && !found.includes(kw)) {
        found.push(kw);
      }
    }
  }

  // Check tech keywords
  for (const kw of TECH_KEYWORDS) {
    if (text.includes(kw) && !found.includes(kw)) {
      found.push(kw);
    }
  }

  return found.slice(0, maxCount);
}

// --- Title extraction ---

export function extractTitle(content: string, maxLen = 60): string {
  // First line or first sentence
  const firstLine = content.split("\n")[0]?.trim() || "";
  const cleaned = firstLine.replace(/^[#\s*-]+/, "").trim();

  if (cleaned.length > 0 && cleaned.length <= maxLen) {
    return cleaned;
  }
  if (cleaned.length > maxLen) {
    return cleaned.slice(0, maxLen) + "...";
  }

  // Fall back to first N chars
  const snippet = content.trim().slice(0, maxLen);
  return snippet + (content.length > maxLen ? "..." : "");
}

// --- Safe filename generation ---

export function generateSafeFilename(title: string, categoryId: string): string {
  const date = new Date().toISOString().split("T")[0];
  const safe = title
    .replace(/[^\w\u4e00-\u9fa5\s-]/g, "")  // Keep word chars, CJK, spaces, hyphens
    .replace(/\s+/g, "-")
    .slice(0, 40);
  return `${date}_${categoryId}_${safe || "untitled"}.md`;
}
