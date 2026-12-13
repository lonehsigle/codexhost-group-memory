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

## 数据和边界

- 条目与最近 50 个本地版本保存在 `$CODEXHOST_DATA_DIR/host-extension-data/group-memory/memory.sqlite`，每库最多 500 条。恢复会新建本地版本；要同步恢复后的内容，需重新预览并发布。删除条目不会抹除已有快照。
- 不自动扫描或注入普通会话，不向第三方记忆服务发送内容，不提炼群后台频道或系统消息。不支持远程群。不要发布密钥或不适合全群看到的内容。
- 禁用或卸载不会撤回已发布的群记忆。可先从对应群库预览并确认「移除插件段落」，或在群共享记忆里手工删除。卸载时如选择删除扩展数据，本地条目和历史版本一并删除。
- 普通会话按需提炼、官方 Codex Desktop 的群读写都依赖同机 `codexhost` CLI 和 Host 外部监听，群发布需要本机 CLI 的写权限。非默认安装位置需确保 Host 的 `PATH` 能找到 CLI。官方 Desktop 的 CLI 暂不提供群容量给插件，预览按 4 KiB 或当前文档大小（取较大者）估算，最终由 Host 校验；邀请成员复盘请使用 Web。

## 开发和打包

需要 Node.js 22.5 或更高版本（内置 `node:sqlite`），无第三方依赖。

```sh
npm test        # 提炼、排序、发布投影和后端版本控制的单元测试
npm run pack    # 生成 dist/group-memory.zip，并检查市场的图片大小限制
npm run icon    # 重新生成 assets/icon.png
```

`scripts/pack.mjs` 按固定清单打包，每次先清空 `dist/`。发布新版本时先递增 `manifest.json` 和 `package.json` 的 `version`，再创建正式 Release：只上传一个 `group-memory.zip`，另将 `assets/` 中的图标和截图作为同名资产上传。

## 许可

本插件以 [LGPL-3.0-only](LICENSE) 许可发布，随包附上 LGPL v3 文本及其引用的 [GPL v3 文本](COPYING.GPL-3.0.txt)。
