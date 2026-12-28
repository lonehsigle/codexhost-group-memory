# 增强记忆库

![增强记忆库](assets/screenshot-library.png)

独立的 codexhost 插件（`group-memory`）。保留 PR #1766 的分类型记忆、反馈排序和衰减思路；使用 `page` 和 `backend`，不修改 Host 核心或 Harness。Desktop 与 Web 共用同一个 Host 的记忆库。

## 1.6.0 更新

1.6.0 适配 CodexHost v0.57 至 v0.65+（含 PR `#2901`/`#2902` 轻量协作模式与结构化群消息契约）。旧数据库无需迁移，不提高最低宿主版本。

- **适配轻量协作模式（`lightweightMode` / `recipientMemberIds`）**：识别已开启轻量协作且存在有效领队的群聊，在左侧群聊列表标注「轻量 / Lightweight」，回到页面刷新群列表时同步感知模式变化；「邀请成员复盘」默认选中领队，为非领队成员标注「仅看定向消息」并提示轻量模式下仅领队掌握完整公开上下文。
- **过滤结构化系统通知与定时触发提示**：在 `groups.mjs` 与 `engine.mjs` 中显式跳过 v0.60+ 结构化系统通知（`systemNotice`）以及定时任务自动触发的提示词消息（`senderType: "user"` 且带 `schedule`），防止把定时任务模板或系统故障通知误提炼进记忆库，同时正常保留定时任务执行后 Agent 的公开结论回复。

### 1.6.0 Summary

Version 1.6.0 adapts to CodexHost v0.57–v0.65+ (including Lightweight Mode from PRs #2901/#2902). Group rooms with active `lightweightMode` are labeled in the sidebar, refresh when toggled, and highlight leader-first reflection while marking non-leader seats as routed-messages-only. Extraction now skips structured `systemNotice` entries and scheduled prompt triggers (`senderType: "user"` with `schedule`) while preserving agent findings. Existing databases need no migration.

## 1.5.0 更新

1.5.0 对照 CodexHost v0.49.0 至 v0.56.1 的扩展、群聊与 CLI 契约做适配。旧数据库无需迁移，也不提高最低宿主版本。

- **修复群成员会话泄漏私聊**：群成员的会话里有宿主注入的群聊上下文，包含群记忆、花名册、他人消息和私聊。旧版从这类会话提炼时，会把其中的私聊和已发布的群记忆列为候选。现在跳过注入内容，并跳过含私聊的整轮对话。
- **提炼你对成员提问的回答**：新版宿主会把你回答成员提问的结果写入群消息（`interactionAnswer`）。提炼时将「问题 → 回答」列为决策候选，勾选后才保存。被跳过的问题、私聊回答不会列出，过长的问题会截短，答案不截短。
- **支持编码后的会话链接**：新版宿主生成的 `codex://threads/…` 与 `thread://…` 链接会对会话 ID 做百分号编码，旧版会拒绝或读错。远端会话仍不支持。
- **CLI 跟随当前宿主**：宿主启动扩展后端时不传入 `CODEXHOST_CLI_PATH`，旧版在非默认安装位置会调用别处的 CLI 或找不到。现在根据运行后端的宿主自带 Node 定位同一安装包内的 CLI。
- **群聊列表自动更新**：独立页面 API 不提供 `watchGroups`，1.4.0 所述的静默刷新实际没有生效。改为回到页面时刷新群名和新群，有变化才重绘，不打断搜索输入。
- **其他**：按宿主实际格式剥离消息引用块；「请输入密码 → …」这类回答会标为疑似凭据。

### 1.5.0 Summary

Version 1.5.0 adapts to CodexHost v0.49.0–v0.56.1. Reviewing a group member's thread no longer surfaces whispers or already published shared memory from the injected group context. Your answers to member questions (`interactionAnswer`) are offered as decision candidates. Percent-encoded thread links are decoded, the CLI is resolved from the running Host's own bundle, and group names refresh when you return to the page. Existing databases need no migration.

## 1.4.1 更新

1.4.1 全面适配最新版 CodexHost（v0.49.0+）的群聊协议、CLI 子命令与隐私边界变更：

- **修复 Desktop 群发布预览 CLI 兼容性**：新版 CodexHost CLI 已移除 `group status` 子命令，`cli.mjs` 改用现役 `codexhost group read <roomId> --limit 1 --format json` 并规范化 `totalSeq` 为 `lastSeq`，解决 Desktop 端点击「发布预览」报 CLI 不可用的问题。
- **拦截群内私聊悄悄话**：在前端 `groups.mjs` 与后端 `engine.mjs` 双重拦截新版 `visibleToMemberIds` / `private: true` 群内私聊消息，确保私密悄悄话绝不会被提炼进记忆库。
- **适配新版消息注释与静默回复**：提炼候选时自动剥离前导 `<response-annotations>...</response-annotations>` 引用注释块，并跳过纯 `[[NO_REPLY]]` 静默回复，避免把引用片段或系统标记误提炼为记忆。
- **适配 Leader Mode、忙碌排队唤醒与远端成员**：自动将群领队（`leaderMemberId`）排到复盘下拉首位并标注「领队 / Leader」，过滤离线远端成员；邀请成员复盘时若成员正忙并进入 `pendingWakes` 队列，返回明确的排队提示而非误报未唤醒。
- **增强 CLI 发现与新版 `thread://` 链接解析**：优先读取 `CODEXHOST_CLI_PATH` 环境变量并补充 Linux 常见安装路径；支持 `thread://<id>?hostId=local` 查询参数，并明确拒绝远端 `hostId` 与 `remote:` / `remote-control:` / `web-remote:` 远端会话。

### 1.4.1 Summary

Version 1.4.1 updates compatibility for CodexHost v0.49.0+: replaces the removed `group status` CLI call with `group read --limit 1` for Desktop publish previews, blocks private group whispers (`visibleToMemberIds` / `private: true`) in both group review and extraction, strips leading `<response-annotations>` blocks and skips `[[NO_REPLY]]` messages, highlights the group leader (`leaderMemberId`), filters offline remote members, handles queued busy-member wakes (`pendingWakes`), prefers `CODEXHOST_CLI_PATH`, and validates `thread://<id>?hostId=...` links.

## 1.4.0 更新

1.4.0 结合开源社区 Agent 记忆与 CodexHost 生态实践，重点增强凭据防泄露、相关性检索、记忆健康生命周期、跨库流转与版本可观测性。正式安装包为 Release 中的 `group-memory.zip`，自行构建时运行 `npm run pack`，再通过「导入插件」选择 `dist/group-memory.zip`。

- **敏感凭据防泄露护栏**：新增纯本地零依赖检测模块，在编辑记忆、录入/复核学习记录、提取候选和群聊发布预览时自动识别常见 API Key、Token、私钥与含密码链接。绝不静默篡改原文，提供显式「一键脱敏」按钮；候选全选默认跳过疑似含敏感凭据的条目；群聊发布预览检测到疑似凭据时需勾选二次确认后方可发布。
- **混合相关性跨库搜索**：跨库搜索从按库顺序截断升级为全局扫描并融合词法相关度（短语加权、词频饱和与长度归一化）和记忆显著度（置顶/活跃加权、低权/有误降权）排序，再取 Top 100；搜索接口支持按 `kind` / `scope` 过滤，结果页支持按类型筛选与一键复制为 Markdown。
- **记忆健康体检与冷归档**：库列表页展示容量（`N / 500`）及活跃/衰减/有误统计，支持按健康状态筛选；为衰减记忆提供显式「确认仍有效」续期操作（不破坏反馈保留内容年龄的语义）；提供二次确认的「归档低权项」，以单次可回滚版本快照将低权与有误记忆移入归档。
- **跨库复制、本地 Markdown 粘贴提取与版本 Diff**：支持将单条记忆跨库复制到全局、项目、Agent 或群聊库（目标为群聊库时仍保持仅写本机、需手动预览发布）；「提炼记忆」支持直接粘贴笔记或 `MEMORY.md` 在本地提取带标签候选；版本历史详情新增与上一版本的 `+ 新增 / ~ 修改 / - 删除` 结构化变更对比。
- **并发与宿主生态加固**：SQLite 默认启用 `WAL` 与 `busy_timeout`，提升 Desktop 与 Web 共用数据库时的并发稳定性；同步适配 CodexHost 亮/暗主题（`colorScheme` / `onColorSchemeChange`）修复深色表单控件外观，可选订阅 `watchGroups` 静默更新群聊列表，筛选框支持 `Esc` 快速清空；打包脚本增加版本一致性、模块依赖完整性、浏览器模块隔离与静态安全门禁。

旧版 SQLite 数据库与历史快照（v1.0–v1.3）完全向后兼容，无需手动迁移。

### 1.4.0 Summary

Version 1.4.0 adds local secret detection with explicit one-click redaction and group publish confirmation, relevance-and-salience ranked cross-library search, a library health overview with explicit validity renewal and two-click low-weight archiving, cross-library memory copying, local pasted Markdown extraction, structured snapshot diffs in history, SQLite WAL mode, CodexHost color-scheme & `watchGroups` support, and stricter static safety checks in `scripts/pack.mjs`. Existing databases and snapshots remain fully compatible without migration.

## 1.3.0 更新

1.3.0 在 1.2.0 基础上改进衰减、检索与编辑冲突处理。正式安装包为 Release 中的 `group-memory.zip`，自行构建时运行 `npm run pack`，再通过「导入插件」选择 `dist/group-memory.zip`。

- 修正内容年龄被反馈操作重置的问题。「有用」「有误」、置顶和归档仍影响权重或发布资格，时间衰减从最近一次新增或编辑结论的时间计算。
- 学习记录增加类型与关键词筛选，可匹配本库所有来源的摘要、关联键、来源编号和处理备注。待复核组按待复核来源数降序排列，数量相同时优先显示最近新增来源的组。历史来源仍保留。
- 跨库搜索、本库筛选和学习记录筛选统一采用 Unicode NFKC 及小写匹配，兼容全角、半角和等价字符。空格分隔的关键词必须全部命中，原文、来源编号和归组规则保持不变。
- 编辑记忆或复核学习记录遇到版本或依据冲突时，输入保留在当前页面，可「复制草稿」后「放弃草稿并刷新」。核对新内容后再编辑，不自动合并或重新提交。草稿只存在当前页面，切库、返回、关闭或重载页面会丢失。

旧版 SQLite 无需迁移，旧条目以已有 `updated` 时间作为内容时间基线，后续改动分别保存操作时间与内容时间。无法恢复旧版本中已被反馈操作覆盖的原始内容时间。旧快照不重写，恢复后继续使用其保存的时间。

### 1.3.0 Summary

Version 1.3.0 preserves content age across feedback, pin and archive operations. The learning inbox gains category and keyword filters over local summaries, keys, sources and review notes, ordered by pending source count and recency. Search uses Unicode NFKC and lowercase matching without rewriting stored text. Editing conflicts keep page-local drafts with explicit copy and discard-and-refresh actions. Leaving the page loses the draft. Existing databases and snapshots remain compatible. Install `group-memory.zip` from the Release assets or build it with `npm run pack`.

## 安装和使用

1. 从 [GitHub Releases](https://github.com/lonehsigle/codexhost-group-memory/releases/latest) 下载 `group-memory.zip`。在 Desktop「设置 → 插件」或 Web「插件 → 插件中心」选择「导入插件」，上传 ZIP。
2. 打开已启用的「增强记忆库」。可以在全局库、项目库、Agent 库或本机群聊库添加记忆。项目库和 Agent 库由用户命名，不自动绑定工作区或成员。跨库搜索按关键词匹配，条目可以手动复制。
3. 用「提炼记忆」扫描最近的群公开消息，或输入本机会话 ID，按需读取最近 10 轮对话。插件只提取带 `决策：`、`经验：`、`规则：`、`纠错：`、`错误：`、`状态：` 等标签的行，以及你在群里对成员提问的回答；勾选后才会保存。Web 也可主动邀请群成员按该格式复盘：这会发送公开消息，可能消耗模型额度，不是在后台自动运行。成员回复后，再点「提取候选」。
4. 在群聊库用「发布预览」检查将写入群共享记忆的完整文档。确认后，插件只维护自己标记的段落，保留原有笔记；Host 在群成员下次唤醒时提供更新。插件段落若经过手工修改，插件不覆盖；可先在群共享记忆里保留整理后的正文并移除插件标记，再重试。

有记忆的库均可按类型或关键词筛选，「复制为 Markdown」会复制当前可见的条目。学习记录有独立的筛选条件，在本库切换待复核与已复核时保留，切库时重置。候选较多时可「全选」后再取消个别条目。编辑时按 `⌘/Ctrl + Enter` 保存，`Esc` 取消。

「有用」「有误」反馈及时间衰减影响发布排序，反馈与置顶、归档操作保留内容年龄。状态还随群消息推进而衰减，规则不按时间衰减。被归档或权重过低的条目不发布。群容量不足时，预览会标出未纳入的条目数。

## 从两次纠错提炼一条记忆

在新项目库「演示」打开「学习记录」。用「记一条」手动写下纠错、错误、改进建议或经验，为每次发生填写不同的来源编号。也可以点击「粘贴 self-improvement 条目」，用这两条合成记录试一遍。

```markdown
## [LRN-20261213-001] correction
**Status**: resolved
### Summary
首次安装误用了 npm
### Metadata
- Pattern-Key: build.pnpm
---
## [LRN-20261213-002] correction
### Summary
更新依赖时再次用了 npm
### Metadata
- Pattern-Key: build.pnpm
```

1. 点「预览条目」核对摘要，再点「全选」和「加入待复核」。本库出现一组纠错、两个来源。再次导入这两条，来源数仍为 2。此时在记忆列表、跨库搜索、Markdown 导出和群发布预览中都找不到这些记录。
2. 点「复核本组」，核对来源，类型选「规则」，写下「本项目统一用 pnpm 安装依赖」。可填写仅本机可见的处理备注。点「提炼为本机记忆」，搜索 `演示 pnpm` 即可看到结论。点「查看依据」可追溯来源、处理时间和版本号。也可以填写原因并「忽略本组待复核项」，不会创建记忆版本。
3. 在同一库「记一条」纠错，来源填 `review-3`，关联键填 `build.pnpm`，写下另一条摘要。新来源需要重新复核。原记忆仍在使用时，可编辑结论后点「更新关联的本机记忆」，在「版本历史」查看之前的版本。复核期间若有人补充了同组依据，页面会保留输入并提示冲突。先复制草稿，再放弃草稿并刷新，核对新增来源后重新编辑。

### 来源和归组

- 同一库、同一类别内，关联键相同的记录归为一组。都没填键时按折叠空白后的摘要匹配。两种匹配都忽略英文字母大小写。不同库独立计数。一次复核处理该组所有待复核来源，历史决定保留。
- 手动编号与粘贴条目 ID 在本库内唯一。同一来源重复导入会跳过，已忽略或已提炼的记录也不会重新打开。同一编号对应不同内容时整批取消，避免覆盖原始依据。
- 粘贴支持 `LRN`、`ERR`、`FEAT` 标准条目，每批 1–50 条、最多 65,536 字符。页面只提取编号、类别、`### Summary` 或 `### Requested Capability` 的首个非空正文行（最多 500 字）和可选的 `- Pattern-Key:`（最多 100 字）。`LRN` 的 `correction` 归为纠错，其余归为经验。`ERR` 归为错误，`FEAT` 归为改进建议。原 `Status`、`See Also`、错误日志和解决详情均不导入。需要合并不同表述时，可在粘贴内容的 `### Metadata` 下补同一个关联键。
- 选「学习记录 → 从会话记录」可按需提取带标签的行，也识别 `建议：` / `Suggestion:`。相同内容在不同群消息或会话轮次中分别计数，重复提取同一出处只算一次。每次最多列出 50 项，勾选后仅进入待复核。原「提炼记忆」仍可直接确认并保存选中的结论。

## 数据和边界

- 条目与最近 50 个本地版本保存在 `$CODEXHOST_DATA_DIR/host-extension-data/group-memory/memory.sqlite`，每库最多 500 条。恢复会新建本地版本；要同步恢复后的内容，需重新预览并发布。删除条目不会抹除已有快照。
- 学习记录单独保存在同一数据库的 `learning_events` 表，按库隔离。本库学习页的检索包含已处理来源和备注，跨库搜索、记忆导出与群发布仍只使用正式记忆。恢复快照、删除正式记忆或旧版本过期都不会清除学习记录及其处理历史。不要在来源、摘要、备注或结论中填写敏感内容。插件不读取 `.learnings/` 目录，不改写原文件。冲突恢复的「复制草稿」会按用户操作复制结论及所填处理备注，请在粘贴前检查。
- 群聊库的提炼操作也只写本机。共享时仍须另行「发布预览」并「确认发布到群聊」。插件段落只使用符合发布条件的记忆类型与正文，来源、关联键、摘要和处理备注不会自动进入群文档。
- 不自动扫描或注入普通会话，不向第三方记忆服务发送内容，不提炼群后台频道、群内私聊悄悄话（`visibleToMemberIds` / `private`）或系统消息。读取群成员会话时，跳过宿主注入的群聊上下文和含私聊的轮次。不支持远程群和远端会话。不要发布密钥或不适合全群看到的内容。
- 禁用或卸载不会撤回已发布的群记忆。可先从对应群库预览并确认「移除插件段落」，或在群共享记忆里手工删除。卸载时如选择删除扩展数据，本地条目和历史版本一并删除。
- 普通会话按需提炼、官方 Codex Desktop 的群读写都依赖同机 `codexhost` CLI 和 Host 外部监听，群发布需要本机 CLI 的写权限。插件依次尝试 `CODEXHOST_CLI_PATH`（宿主目前不会传入）、当前 Host 安装包内的 CLI、默认安装位置和 `PATH`。官方 Desktop 的 CLI 暂不提供群容量给插件，预览按 4 KiB 或当前文档大小（取较大者，上限 256 KiB）估算，最终由 Host 校验；邀请成员复盘请使用 Web。

## 开发和打包

需要 Node.js 22.5 或更高版本（内置 `node:sqlite`），无第三方依赖。

```sh
npm test        # 提炼、衰减、搜索、页面交互、冲突保护和群发布边界测试
npm run pack    # 生成 dist/group-memory.zip，并检查市场的图片大小限制
npm run icon    # 重新生成 assets/icon.png
```

`scripts/pack.mjs` 按固定清单打包，每次先清空 `dist/`。发布新版本时先递增 `manifest.json` 和 `package.json` 的 `version`，再创建正式 Release：只上传一个 `group-memory.zip`，另将 `assets/` 中的图标和截图作为同名资产上传。

### 设计依据

借鉴 self-improvement 的分类、复发关联和人工提炼流程，采用可核对的来源与显式关联键，避免根据相似措辞自动改变记忆。以下链接固定到调研时的实现，插件未引入这些项目的代码或服务。

- [agent-memory 的来源指针与前序记录](https://github.com/tigerless-labs/agent-memory/blob/2648ba02d3c0364f9787f0e8fb49f69f47d2e3f7/packages/core/src/agent_memory/core/store.py#L259-L282)启发了记忆 ID 与处理版本的关联，本插件沿用已有的 SQLite 快照。
- [Hindsight 按不同来源计数](https://github.com/hindsightai/hindsight/blob/fe2a6ddba4b05af7a0acced50cc207bcc97ec001/hindsight-api-slim/hindsight_api/engine/memories/pg/consolidation.py#L150-L181)启发了按出处去重和复核前再检查来源变化。来源数只辅助复核，不自动增加记忆权重。
- [TencentDB Agent Memory 的私有与团队可见范围](https://github.com/TencentCloud/TencentDB-Agent-Memory/blob/8dd01fedd2741b75503a1c0b8acd3beb69e97a50/MemoryCore/src/metadata/service/permission-checker.ts#L65-L113)启发了复核与共享分离。本插件以当前 Host 为本地数据边界，不提供多人账号权限控制。
- [agent-memory-sqlite-fts5](https://github.com/privatebyte-com/agent-memory-sqlite-fts5) 与 [codexhost-second-brain](https://github.com/sduhantao-maker/codexhost-second-brain) 启发了 SQLite WAL 并发加固与写入/发布前敏感凭据检测机制（本插件坚持显式提示与手动脱敏，不静默改写用户文本）。
- [agent-memory-sqlite](https://github.com/Jerome-guo/agent-memory-sqlite) 启发了词法相关度与记忆质量融合排序；[claude-memory-health](https://github.com/alexknowshtml/claude-memory-health) 启发了热/冷记忆健康概览与低权条目批量归档。
- [codexhost-group-task-board](https://github.com/lonehsigle/codexhost-group-task-board) 启发了二次确认批量清理、CodexHost 主题同步（`colorScheme`）、`watchGroups` 静默刷新与发布级静态安全打包校验。

## 许可

本插件以 [LGPL-3.0-only](LICENSE) 许可发布，随包附上 LGPL v3 文本及其引用的 [GPL v3 文本](COPYING.GPL-3.0.txt)。
