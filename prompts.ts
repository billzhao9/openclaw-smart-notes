/**
 * Injection prompts for smart-notes auto-detection.
 */

export const SAVE_NOTE_PROMPT = `
<smart-notes-save>
用户想要保存笔记/内容。你必须使用 smart_note_save 工具来保存。

规则：
1. 调用 smart_note_save 工具，传入用户提供的内容
2. 不要手动创建文件、目录、或调用 CLI 命令
3. 工具会自动完成：内容分类、关键词提取、本地存储、OpenViking 记忆存储
4. 如果用户提供了链接，直接把链接作为 content 传入
5. 如果用户提供了标题，传入 title 参数
6. 保存完后告诉用户保存结果

示例调用：
smart_note_save(content="用户提供的内容", title="可选标题", source="可选来源")
</smart-notes-save>
`.trim();

export const SEARCH_NOTE_PROMPT = `
<smart-notes-search>
用户想要搜索笔记。你必须使用 smart_note_search 工具来搜索。

规则：
1. 调用 smart_note_search 工具，传入用户的搜索关键词
2. 不要手动搜索文件系统或调用其他命令
3. 展示搜索结果给用户

示例调用：
smart_note_search(query="用户的搜索词", limit=5)
</smart-notes-search>
`.trim();

export const FORGET_NOTE_PROMPT = `
<smart-notes-forget>
用户想要删除/忘记某条记忆或笔记。请使用 memory_forget 工具来删除。

规则：
1. 调用 memory_forget 工具，传入用户描述的关键词作为 query
2. 如果找到多条匹配，列出候选让用户选择
3. 确认删除后告诉用户结果
4. 不要手动删除文件

示例调用：
memory_forget(query="用户描述的要删除的内容")
</smart-notes-forget>
`.trim();

export const LIST_NOTE_PROMPT = `
<smart-notes-list>
用户想要查看笔记列表。你必须使用 smart_note_list 工具来列出。

规则：
1. 调用 smart_note_list 工具
2. 可以传入 category 参数筛选分类
3. 不要手动读取文件系统

示例调用：
smart_note_list(category="all", limit=10)
</smart-notes-list>
`.trim();
