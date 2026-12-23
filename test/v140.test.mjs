import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { test } from "node:test";
import { activate } from "../backend.mjs";
import { project } from "../engine.mjs";
import { parseLearnings } from "../learning-import.mjs";
import { mount } from "../page.mjs";

const fakeGitHub = ["ghp", "c".repeat(36)].join("_");
const fakeAws = "AKIA" + "0123456789ABCDEF";

function createElement(tag) {
  return {
    tag,
    children: [],
    dataset: {},
    style: {},
    classList: { add() {}, remove() {} },
    append(...children) {
      this.children.push(...children);
    },
    replaceChildren(...children) {
      this.children = children;
    },
    setAttribute(key, value) {
      this[key] = value;
    },
    get textContent() {
      return this.children.map((child) => (typeof child === "string" ? child : child.textContent)).join("");
    },
    set textContent(value) {
      this.children = [String(value)];
    },
    focus() {},
  };
}

function nodes(node, hidden = false) {
  if (!hidden && node.hidden) return [];
  return [node, ...node.children.filter((child) => child.tag).flatMap((child) => nodes(child, hidden))];
}

function setupBackend(context, seed) {
  const dataDir = mkdtempSync(join(tmpdir(), "group-memory-v140-"));
  if (seed) {
    const db = new DatabaseSync(join(dataDir, "memory.sqlite"));
    seed(db);
    db.close();
  }
  const handlers = new Map();
  const dispose = activate({ dataDir, handle: (method, fn) => handlers.set(method, fn) });
  context.after(() => {
    dispose();
    rmSync(dataDir, { recursive: true, force: true });
  });
  const call = (method, params) => handlers.get(method)(params);
  const value = async (method, params) => {
    const response = await call(method, params);
    assert.equal(response.error, undefined, `${method} failed: ${response.error}`);
    return response.value;
  };
  return { call, value, dataDir };
}

test("cross-library search ranks exact & high-salience hits first and supports kind/scope filters", async (context) => {
  const { value } = setupBackend(context);
  await value("change", { scope: "project:Alpha", title: "Alpha", version: 0, action: "create" });
  await value("change", {
    scope: "project:Alpha",
    title: "Alpha",
    version: 1,
    action: "add",
    entries: [{ kind: "rule", text: "pnpm lockfile must stay committed" }],
  });
  const alphaId = (await value("read", { scope: "project:Alpha" })).items[0].id;
  await value("change", { scope: "project:Alpha", title: "Alpha", version: 2, action: "pinned", id: alphaId });

  await value("change", { scope: "project:Beta", title: "Beta", version: 0, action: "create" });
  await value("change", {
    scope: "project:Beta",
    title: "Beta",
    version: 1,
    action: "add",
    entries: [{ kind: "state", text: "Temporary note about pnpm and an unrelated lockfile issue" }],
  });
  const betaId = (await value("read", { scope: "project:Beta" })).items[0].id;
  // Flag Beta entry as harmful twice so salience drops to 0 while Beta stays most recently updated.
  await value("change", { scope: "project:Beta", title: "Beta", version: 2, action: "harmful", id: betaId });
  await value("change", { scope: "project:Beta", title: "Beta", version: 3, action: "harmful", id: betaId });

  const hits = await value("search", { query: "pnpm lockfile" });
  assert.equal(hits.length, 2);
  assert.equal(hits[0].scope, "project:Alpha");
  assert.equal(hits[1].scope, "project:Beta");

  const ruleOnly = await value("search", { query: "pnpm lockfile", kind: "rule" });
  assert.deepEqual(ruleOnly.map((item) => item.scope), ["project:Alpha"]);

  const betaOnly = await value("search", { query: "pnpm lockfile", scope: "project:Beta" });
  assert.deepEqual(betaOnly.map((item) => item.scope), ["project:Beta"]);
});

test("verify renews decayed content age and archiveInactive cold-archives low-weight items atomically", async (context) => {
  const staleTime = Date.now() - 120 * 86_400_000;
  const freshTime = Date.now();
  const { call, value } = setupBackend(context, (db) => {
    db.exec(`CREATE TABLE snapshots (
      scope TEXT NOT NULL, version INTEGER NOT NULL, title TEXT NOT NULL,
      updated INTEGER NOT NULL, action TEXT NOT NULL, items TEXT NOT NULL,
      PRIMARY KEY(scope, version)
    )`);
    db.prepare("INSERT INTO snapshots VALUES ('global', 1, 'Global', ?, 'add', ?)").run(
      freshTime,
      JSON.stringify([
        {
          id: "stale-keep",
          kind: "decision",
          text: "Keep SQLite single-file",
          source: "",
          seq: 0,
          helpful: 0,
          harmful: 0,
          updated: staleTime,
          contentUpdated: staleTime,
          pinned: false,
          archived: false,
        },
        {
          id: "stale-archive",
          kind: "pattern",
          text: "Old workaround for legacy Node",
          source: "",
          seq: 0,
          helpful: 0,
          harmful: 0,
          updated: staleTime,
          contentUpdated: staleTime,
          pinned: false,
          archived: false,
        },
        {
          id: "active-rule",
          kind: "rule",
          text: "Never leak tokens",
          source: "",
          seq: 0,
          helpful: 0,
          harmful: 0,
          updated: staleTime,
          contentUpdated: staleTime,
          pinned: false,
          archived: false,
        },
      ]),
    );
  });

  const before = await value("read", { scope: "global" });
  assert.equal(before.items.find((item) => item.id === "stale-keep").stale, true);
  assert.equal(before.items.find((item) => item.id === "active-rule").active, true);

  // Confirm one decayed entry as still valid.
  await value("change", { scope: "global", title: "Global", version: 1, action: "verify", id: "stale-keep" });
  const afterVerify = await value("read", { scope: "global" });
  assert.equal(afterVerify.items.find((item) => item.id === "stale-keep").active, true);
  assert.equal(afterVerify.items.find((item) => item.id === "stale-archive").active, false);

  // Stale optimistic version is rejected for archiveInactive.
  assert.equal(
    (await call("change", { scope: "global", title: "Global", version: 1, action: "archiveInactive" })).error,
    "conflict",
  );

  // Archive remaining inactive entries in one snapshot.
  const archived = await value("change", {
    scope: "global",
    title: "Global",
    version: 2,
    action: "archiveInactive",
  });
  assert.deepEqual(archived, { version: 3, archivedCount: 1 });
  const afterArchive = await value("read", { scope: "global" });
  assert.equal(afterArchive.items.find((item) => item.id === "stale-archive").archived, true);
  assert.equal(afterArchive.items.find((item) => item.id === "stale-keep").archived, false);

  // Calling again with no inactive items is a no-op without bumping version.
  const noop = await value("change", {
    scope: "global",
    title: "Global",
    version: 3,
    action: "archiveInactive",
  });
  assert.deepEqual(noop, { version: 3, archivedCount: 0 });
});

test("review supports local pasted Markdown extraction and project reports secretCount", async (context) => {
  const { value } = setupBackend(context);
  const pasted = [
    "- [规则] 发布前运行 npm run pack",
    "- [决策] 保持零第三方依赖",
    "建议：支持导出前脱敏检查",
  ].join("\n");

  const direct = await value("review", { scope: "global", text: pasted });
  assert.equal(direct.length, 2);
  assert.equal(direct[0].source, "paste");

  const learningEntries = await value("review", { scope: "global", text: pasted, occurrences: true });
  assert.equal(learningEntries.length, 3);
  assert.ok(learningEntries.some((entry) => entry.kind === "suggestion"));

  const plan = project({
    scope: "group:00000000-0000-0000-0000-000000000000",
    items: [
      {
        id: "1",
        kind: "rule",
        text: `Do not hardcode ${fakeGitHub} in scripts`,
        seq: 0,
        helpful: 0,
        harmful: 0,
        pinned: false,
        archived: false,
        updated: Date.now(),
      },
    ],
    lastSeq: 0,
    content: "",
    limit: 4096,
    chinese: true,
    remove: false,
  });
  assert.equal(plan.secretCount, 1);

  // Extended 4-8 character learning IDs are accepted by parseLearnings.
  const parsed = parseLearnings("## [LRN-20261217-ABCD] correction\n### Summary\nUse WAL mode");
  assert.equal(parsed[0].source, "LRN-20261217-ABCD");
});

test("page supports secret redaction, risky candidate skip, cross-library copy, version diff, theme & group refresh on return", async (context) => {
  const { call, value } = setupBackend(context);
  const roomId = "00000000-0000-0000-0000-000000000000";
  const groupScope = `group:${roomId}`;
  const originalDocument = globalThis.document;
  const originalNavigator = Object.getOwnPropertyDescriptor(globalThis, "navigator");
  const page = new EventTarget();
  globalThis.document = Object.assign(page, { createElement, visibilityState: "visible" });
  Object.defineProperty(globalThis, "navigator", {
    configurable: true,
    value: { clipboard: { writeText: async () => {} } },
  });

  let schemeListener;
  let roomTitle = "Dev Room";
  const published = [];
  const root = createElement("root");
  const stop = mount(root, {
    signal: new AbortController().signal,
    locale: "zh-CN",
    hostTarget: "desktop",
    colorScheme: "dark",
    onColorSchemeChange: (fn) => {
      schemeListener = fn;
      return () => {};
    },
    onLocaleChange: () => () => {},
    backend: {
      async invoke(method, params) {
        if (method === "group") {
          if (params.action === "list") return { value: { rooms: [{ roomId, title: roomTitle, lastSeq: 10 }] } };
          if (params.action === "memory/read") return { value: { roomId, memoryVersion: 1, content: "" } };
          if (params.action === "status") return { value: { roomId, lastSeq: 10 } };
          if (params.action === "memory/update") {
            published.push(params.content);
            return { value: { room: { roomId }, content: params.content } };
          }
        }
        return call(method, params);
      },
    },
  });

  context.after(() => {
    stop();
    if (originalDocument === undefined) delete globalThis.document;
    else globalThis.document = originalDocument;
    if (originalNavigator) Object.defineProperty(globalThis, "navigator", originalNavigator);
    else delete globalThis.navigator;
  });

  await new Promise((resolve) => setImmediate(resolve));
  const click = async (label) => {
    const btn = nodes(root).find((node) => node.tag === "button" && node.textContent === label);
    assert.ok(btn && !btn.disabled, `Missing or disabled button: ${label}`);
    await btn.onclick();
  };
  const field = (label) => {
    const input = nodes(root).find((node) => node["aria-label"] === label);
    assert.ok(input, `Missing field: ${label}`);
    return input;
  };

  // Theme synced on mount and updates dynamically.
  const shell = root.children[0];
  assert.equal(shell.dataset.colorScheme, "dark");
  schemeListener("light");
  assert.equal(shell.dataset.colorScheme, "light");

  // Editor detects secrets and allows explicit one-click redaction.
  await click("添加记忆");
  const editorInput = field("写下需要记住的结论，最多 500 字");
  editorInput.value = `Use token ${fakeGitHub} in CI`;
  editorInput.oninput();
  assert.ok(nodes(root).some((node) => node.textContent === "一键脱敏"));
  await click("一键脱敏");
  assert.equal(editorInput.value, "Use token [REDACTED:github_token] in CI");
  await click("保存");
  assert.equal((await value("read", { scope: "global" })).items[0].text, "Use token [REDACTED:github_token] in CI");

  // Cross-library copy to group library does NOT publish automatically.
  await click("复制到库");
  await click("复制到库");
  assert.equal((await value("read", { scope: groupScope })).items.length, 1);
  assert.equal(published.length, 0);

  // Version history displays structured diff (+ 新增).
  await click("版本历史");
  const v1Button = nodes(root).find((node) => node.tag === "button" && node.textContent.startsWith("v1 ·"));
  await v1Button.onclick();
  assert.ok(nodes(root).some((node) => node.className === "ml-diff-add"));
  await click("返回");
  await click("返回");

  // Pasted extraction skips risky candidates on Select All.
  await click("提炼记忆");
  const pasteArea = field("或从文本 / Markdown 提取");
  pasteArea.value = `- [规则] 安全的规则条目\n- [规则] 危险密钥 ${fakeAws}`;
  await click("从文本提取候选");
  const selectAll = nodes(root).find((node) => node.type === "checkbox");
  selectAll.checked = true;
  selectAll.onchange();
  await click("保存所选 (1)");
  const globalItems = (await value("read", { scope: "global" })).items;
  assert.ok(globalItems.some((item) => item.text === "安全的规则条目"));
  assert.ok(!globalItems.some((item) => item.text.includes("AKIA")));

  // Group publish gates publishing when a secret is present in preview.
  await value("change", {
    scope: groupScope,
    title: "Dev Room",
    version: 1,
    action: "add",
    entries: [{ kind: "rule", text: `Leak ${fakeAws}` }],
  });
  await click("Dev Room");
  await click("发布预览");
  const publishBtn = nodes(root).find((node) => node.tag === "button" && node.textContent === "确认发布到群聊");
  assert.equal(publishBtn.disabled, true);
  const confirmBox = nodes(root).find((node) => node.type === "checkbox");
  confirmBox.checked = true;
  confirmBox.onchange();
  assert.equal(publishBtn.disabled, false);
  await publishBtn.onclick();
  assert.equal(published.length, 1);

  // Returning to the page picks up renamed rooms, but only redraws the sidebar when something changed.
  const search = () => field("搜索所有记忆库");
  const returnToPage = async () => {
    page.dispatchEvent(new Event("visibilitychange"));
    await new Promise((resolve) => setTimeout(resolve, 220));
  };
  const before = search();
  await returnToPage();
  assert.equal(search(), before);
  roomTitle = "Dev Room Renamed";
  await returnToPage();
  assert.notEqual(search(), before);
  assert.ok(nodes(root).some((node) => node.tag === "button" && node.textContent === "Dev Room Renamed"));

  roomTitle = "Renamed after leaving";
  stop();
  await returnToPage();
  assert.equal(root.children.length, 0);
});
