/**
 * Smart notes intent detection.
 *
 * Only detects note-specific intents (save, forget, search, list).
 * For recall (questions), only fires when the message is clearly a
 * question and NOT a task/build request.
 *
 * Everything else → skip (let superpowers handle it).
 */

// --- Forget intent (highest priority) ---

const FORGET_INTENT_PATTERNS = [
  /(?:忘掉|忘记|删除|删掉|去掉|移除|清除|抹掉).{0,30}(?:记忆|笔记|记录|备忘)/i,
  /(?:忘掉|忘记|删除|删掉).{0,20}(?:关于|有关)/i,
  /(?:forget|delete|remove|erase|clear)\s+(?:the\s+)?(?:memory|note|record|memo)/i,
];

// --- Save intent ---

const SAVE_INTENT_PATTERNS = [
  /(?:帮我|帮忙|请|麻烦)?.{0,10}(?:保存|存下|记录|记下|收藏|备忘|存档)/i,
  /(?:保存|存下|记录|记下|收藏).{0,10}(?:一下|下来|一条|这个|这条|笔记|备忘|书签|链接)/i,
  /(?:笔记|备忘|书签|收藏)\s*[:：]/i,
  /(?:写|存)(?:个|一个|条|一条)(?:笔记|备忘|记录)/i,
  /(?:这个|这条|这段).{0,10}(?:记下来|保存|收藏|存起来)/i,
  /(?:save|store|bookmark|jot down|write down)\s+(?:this|that|a|the)/i,
  /(?:take|make|create|add)\s+(?:a\s+)?(?:note|bookmark|memo)/i,
  // "记住" + noun phrase (but NOT "记住" + task-like verb)
  /(?:记住).{0,5}(?:个|这个|一下|：|:)/i,
];

// --- Search/list intent ---

const SEARCH_INTENT_PATTERNS = [
  /(?:找|搜|查|搜索|检索|查找|翻).{0,10}(?:笔记|备忘|记录|书签|收藏)/i,
  /(?:之前|以前|上次).{0,10}(?:记|存|保存|收藏).{0,10}(?:的|过)/i,
  /(?:search|find|look for)\s+(?:my\s+)?(?:notes?|bookmarks?|memos?)/i,
];

const LIST_INTENT_PATTERNS = [
  /(?:列|列出|看看|显示|展示).{0,10}(?:笔记|备忘|记录|书签|收藏)/i,
  /(?:最近|all|所有).{0,10}(?:笔记|备忘|记录|书签|收藏)/i,
  /(?:list|show|display)\s+(?:my\s+)?(?:notes?|bookmarks?|memos?)/i,
];

// --- Task/build patterns (MUST NOT intercept — let superpowers handle) ---

const TASK_PATTERNS = [
  /(?:帮我|帮忙|请|能|能否|可以).{0,15}(?:做|写|开发|实现|搭建|创建|设计|构建|部署|编写)/i,
  /(?:做|写|开发|实现|搭建|创建|设计|构建)一[个下]/i,
  /(?:写|编写|开发|实现).{0,15}(?:代码|脚本|程序|函数|类|组件|模块|插件|工具|功能|系统|应用)/i,
  /(?:需要|想要|打算).{0,10}(?:做|写|开发|实现|创建|设计|搭建)/i,
  /(?:build|create|implement|develop|design|write|make)\s+(?:a|an|the|me)/i,
  /(?:can you|could you|help me)\s+(?:write|build|create|make|develop)/i,
  /(?:add|integrate|refactor|rewrite|migrate|deploy)\s/i,
];

// --- Recall: only for pure questions that are NOT task requests ---

const QUESTION_PATTERNS = [
  /(?:是|有没有|对不对).{1,30}(?:么|吗|呢|？|\?)$/i,
  /(?:什么|谁|哪|几|多少|为什么|怎么|如何|何时|哪里)/i,
  /\?$/,
];

// --- Simple skip ---

const SKIP_PATTERNS = [
  /^.{0,5}$/,
  /^(?:ok|好|嗯|行|是的|对|yes|no|sure|thanks|谢谢|明白|知道了|继续|next|done)$/i,
  /^\/[a-z]/i,
  /^(?:hi|hello|hey|你好|早|晚安)[\s!！]*$/i,
];

// --- Types ---

export type NoteDetectionMode =
  | "save"
  | "forget"
  | "search"
  | "recall"
  | "list"
  | "skip";

export type NoteDetection = {
  mode: NoteDetectionMode;
  reason: string;
  extractedLink?: string;
};

const LINK_PATTERN = /https?:\/\/[^\s<>"{}|\\^`\[\]]+/i;

export function detectNoteIntent(text: string): NoteDetection {
  const trimmed = text.trim();

  // Skip
  for (const p of SKIP_PATTERNS) {
    if (p.test(trimmed)) {
      return { mode: "skip", reason: "skip" };
    }
  }

  // Task passthrough — NEVER intercept, let superpowers handle
  for (const p of TASK_PATTERNS) {
    if (p.test(trimmed)) {
      return { mode: "skip", reason: "task_passthrough" };
    }
  }

  // Forget (before save!)
  for (const p of FORGET_INTENT_PATTERNS) {
    if (p.test(trimmed)) {
      return { mode: "forget", reason: "forget_intent" };
    }
  }

  // Save
  for (const p of SAVE_INTENT_PATTERNS) {
    if (p.test(trimmed)) {
      const link = trimmed.match(LINK_PATTERN);
      return { mode: "save", reason: "save_intent", extractedLink: link?.[0] };
    }
  }

  // Search
  for (const p of SEARCH_INTENT_PATTERNS) {
    if (p.test(trimmed)) {
      return { mode: "search", reason: "search_intent" };
    }
  }

  // List
  for (const p of LIST_INTENT_PATTERNS) {
    if (p.test(trimmed)) {
      return { mode: "list", reason: "list_intent" };
    }
  }

  // Recall — only for questions, and only if NOT a task
  for (const p of QUESTION_PATTERNS) {
    if (p.test(trimmed)) {
      return { mode: "recall", reason: "question_recall" };
    }
  }

  // Default: skip — let other plugins (superpowers) handle it
  return { mode: "skip", reason: "no_note_intent" };
}
