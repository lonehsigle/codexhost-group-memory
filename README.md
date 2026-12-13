# 增强记忆库

![增强记忆库](assets/screenshot-library.png)

独立的 codexhost 插件（`group-memory`）。保留 PR #1766 的分类型记忆、反馈排序和衰减思路；使用 `page` 和 `backend`，不修改 Host 核心或 Harness。Desktop 与 Web 共用同一个 Host 的记忆库。

## 安装和使用

1. 从 [GitHub Releases](https://github.com/lonehsigle/codexhost-group-memory/releases/latest) 下载 `group-memory.zip`。在 Desktop「设置 → 插件」或 Web「插件 → 插件中心」选择「导入插件」，上传 ZIP。
2. 打开已启用的「增强记忆库」。可以在全局库、项目库、Agent 库或本机群聊库添加记忆。项目库和 Agent 库由用户命名，不自动绑定工作区或成员。跨库搜索按关键词匹配，条目可以手动复制。
3. 用「提炼记忆」扫描最近的群公开消息，或输入本机会话 ID，按需读取最近 10 轮对话。插件只提取带 `决策：`、`经验：`、`规则：`、`纠错：`、`错误：`、`状态：` 等标签的行；勾选后才会保存。Web 也可主动邀请群成员按该格式复盘：这会发送公开消息，可能消耗模型额度，不是在后台自动运行。成员回复后，再点「提取候选」。
4. 在群聊库用「发布预览」检查将写入群共享记忆的完整文档。确认后，插件只维护自己标记的段落，保留原有笔记；Host 在群成员下次唤醒时提供更新。插件段落若经过手工修改，插件不覆盖；可先在群共享记忆里保留整理后的正文并移除插件标记，再重试。

记忆超过 5 条时，可按类型或关键词筛选当前库；「复制为 Markdown」会复制当前可见的条目。候选较多时可「全选」后再取消个别条目。编辑时按 `⌘/Ctrl + Enter` 保存，`Esc` 取消。

「有用」「有误」反馈及时间衰减影响发布排序；状态还随群消息推进而衰减，规则不按时间衰减。被归档或权重过低的条目不发布。群容量不足时，预览会标出未纳入的条目数。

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
3. 在同一库「记一条」纠错，来源填 `review-3`，关联键填 `build.pnpm`，写下另一条摘要。新来源需要重新复核。原记忆仍在使用时，可编辑结论后点「更新关联的本机记忆」，在「版本历史」查看之前的版本。复核期间若有人补充了同组依据，请刷新后重新核对。

### 来源和归组

- 同一库、同一类别内，关联键相同的记录归为一组。都没填键时按折叠空白后的摘要匹配。两种匹配都忽略英文字母大小写。不同库独立计数。一次复核处理该组所有待复核来源，历史决定保留。
- 手动编号与粘贴条目 ID 在本库内唯一。同一来源重复导入会跳过，已忽略或已提炼的记录也不会重新打开。同一编号对应不同内容时整批取消，避免覆盖原始依据。
- 粘贴支持 `LRN`、`ERR`、`FEAT` 标准条目，每批 1–50 条、最多 65,536 字符。页面只提取编号、类别、`### Summary` 或 `### Requested Capability` 的首个非空正文行（最多 500 字）和可选的 `- Pattern-Key:`（最多 100 字）。`LRN` 的 `correction` 归为纠错，其余归为经验。`ERR` 归为错误，`FEAT` 归为改进建议。原 `Status`、`See Also`、错误日志和解决详情均不导入。需要合并不同表述时，可在粘贴内容的 `### Metadata` 下补同一个关联键。
- 选「学习记录 → 从会话记录」可按需提取带标签的行，也识别 `建议：` / `Suggestion:`。相同内容在不同群消息或会话轮次中分别计数，重复提取同一出处只算一次。每次最多列出 50 项，勾选后仅进入待复核。原「提炼记忆」仍可直接确认并保存选中的结论。

## 数据和边界

- 条目与最近 50 个本地版本保存在 `$CODEXHOST_DATA_DIR/host-extension-data/group-memory/memory.sqlite`，每库最多 500 条。恢复会新建本地版本；要同步恢复后的内容，需重新预览并发布。删除条目不会抹除已有快照。
- 学习记录单独保存在同一数据库的 `learning_events` 表，按库隔离。恢复快照、删除正式记忆或旧版本过期都不会清除学习记录及其处理历史。不要在来源、摘要、备注或结论中填写敏感内容。插件不读取 `.learnings/` 目录，不改写原文件。
- 群聊库的提炼操作也只写本机。共享时仍须另行「发布预览」并「确认发布到群聊」。插件段落只使用符合发布条件的记忆类型与正文，来源、关联键、摘要和处理备注不会自动进入群文档。
- 不自动扫描或注入普通会话，不向第三方记忆服务发送内容，不提炼群后台频道或系统消息。不支持远程群。不要发布密钥或不适合全群看到的内容。
- 禁用或卸载不会撤回已发布的群记忆。可先从对应群库预览并确认「移除插件段落」，或在群共享记忆里手工删除。卸载时如选择删除扩展数据，本地条目和历史版本一并删除。
- 普通会话按需提炼、官方 Codex Desktop 的群读写都依赖同机 `codexhost` CLI 和 Host 外部监听，群发布需要本机 CLI 的写权限。非默认安装位置需确保 Host 的 `PATH` 能找到 CLI。官方 Desktop 的 CLI 暂不提供群容量给插件，预览按 4 KiB 或当前文档大小（取较大者）估算，最终由 Host 校验；邀请成员复盘请使用 Web。

## 开发和打包

需要 Node.js 22.5 或更高版本（内置 `node:sqlite`），无第三方依赖。

```sh
npm test        # 提炼、排序、学习记录、版本控制和群发布边界测试
npm run pack    # 生成 dist/group-memory.zip，并检查市场的图片大小限制
npm run icon    # 重新生成 assets/icon.png
```

`scripts/pack.mjs` 按固定清单打包，每次先清空 `dist/`。发布新版本时先递增 `manifest.json` 和 `package.json` 的 `version`，再创建正式 Release：只上传一个 `group-memory.zip`，另将 `assets/` 中的图标和截图作为同名资产上传。

### 设计依据

借鉴 self-improvement 的分类、复发关联和人工提炼流程，采用可核对的来源与显式关联键，避免根据相似措辞自动改变记忆。以下链接固定到调研时的实现，插件未引入这些项目的代码或服务。

- [agent-memory 的来源指针与前序记录](https://github.com/tigerless-labs/agent-memory/blob/2648ba02d3c0364f9787f0e8fb49f69f47d2e3f7/packages/core/src/agent_memory/core/store.py#L259-L282)启发了记忆 ID 与处理版本的关联，本插件沿用已有的 SQLite 快照。
- [Hindsight 按不同来源计数](https://github.com/hindsightai/hindsight/blob/fe2a6ddba4b05af7a0acced50cc207bcc97ec001/hindsight-api-slim/hindsight_api/engine/memories/pg/consolidation.py#L150-L181)启发了按出处去重和复核前再检查来源变化。来源数只辅助复核，不自动增加记忆权重。
- [TencentDB Agent Memory 的私有与团队可见范围](https://github.com/TencentCloud/TencentDB-Agent-Memory/blob/8dd01fedd2741b75503a1c0b8acd3beb69e97a50/MemoryCore/src/metadata/service/permission-checker.ts#L65-L113)启发了复核与共享分离。本插件以当前 Host 为本地数据边界，不提供多人账号权限控制。

## 许可

本插件以 [LGPL-3.0-only](LICENSE) 许可发布，随包附上 LGPL v3 文本及其引用的 [GPL v3 文本](COPYING.GPL-3.0.txt)。
