import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { activate } from "../backend.mjs";
import { mount } from "../page.mjs";

function createElement(tag) {
  return {
    tag, children: [], dataset: {}, classList: { add() {}, remove() {} },
    append(...children) { this.children.push(...children); },
    replaceChildren(...children) { this.children = children; },
    setAttribute(key, value) { this[key] = value; },
    get textContent() {
      return this.children.map((child) => typeof child === "string" ? child : child.textContent).join("");
    },
    set textContent(value) { this.children = [String(value)]; },
    focus() {},
  };
}

function nodes(node, hidden = false) {
  if (!hidden && node.hidden) return [];
  return [node, ...node.children.filter((child) => child.tag).flatMap((child) => nodes(child, hidden))];
}

async function setup(context) {
  const dataDir = mkdtempSync(join(tmpdir(), "group-memory-page-"));
  const handlers = new Map();
  const dispose = activate({ dataDir, handle: (method, handler) => handlers.set(method, handler) });
  const call = (method, params) => handlers.get(method)(params);
  const value = async (method, params) => {
    const response = await call(method, params);
    assert.equal(response.error, undefined, `${method} failed: ${response.error}`);
    return response.value;
  };
  const originalDocument = globalThis.document;
  const originalNavigator = Object.getOwnPropertyDescriptor(globalThis, "navigator");
  const copies = [];
  const requests = [];
  globalThis.document = Object.assign(new EventTarget(), { createElement });
  Object.defineProperty(globalThis, "navigator", {
    configurable: true,
    value: { clipboard: { writeText: async (text) => copies.push(text) } },
  });
  const root = createElement("root");
  let stop;
  context.after(() => {
    stop?.();
    dispose();
    if (originalDocument === undefined) delete globalThis.document;
    else globalThis.document = originalDocument;
    if (originalNavigator) Object.defineProperty(globalThis, "navigator", originalNavigator);
    else delete globalThis.navigator;
    rmSync(dataDir, { recursive: true, force: true });
  });
  const start = async () => {
    stop = mount(root, {
      signal: new AbortController().signal, locale: "zh-CN", hostTarget: "desktop",
      onLocaleChange: () => () => {},
      backend: {
        async invoke(method, params) {
          requests.push({ method, params });
          if (method === "group") {
            assert.equal(params.action, "list");
            return { value: { rooms: [] } };
          }
          return call(method, params);
        },
      },
    });
    await new Promise((resolve) => setImmediate(resolve));
  };
  const click = async (label) => {
    const button = nodes(root).find((node) => node.tag === "button" && node.textContent === label);
    assert.ok(button && !button.disabled, `Missing or disabled button ${label}`);
    await button.onclick();
  };
  const field = (label) => {
    const input = nodes(root).find((node) => node["aria-label"] === label);
    assert.ok(input, `Missing field ${label}`);
    return input;
  };
  const articles = (hidden = false) => nodes(root, hidden).filter((node) => node.tag === "article");
  const status = () => nodes(root).find((node) => node.className === "ml-status").textContent;
  const add = async (text, scope = "global", kind = "decision", title = "Global") => {
    const { version } = await value("read", { scope });
    await value("change", { scope, version, title, action: "add", entries: [{ kind, text }] });
  };
  const record = (entries, scope = "global") => value("record", { scope, entries });
  return { value, start, click, field, articles, status, add, record, requests, copies, root };
}

test("cross-library search normalizes Unicode while keeping pending evidence and archived memory private", async (context) => {
  const page = await setup(context);
  await page.add("Run ＰＮＰＭ with lockfile", "project:Ｄｅｍｏ", "rule", "Ｄｅｍｏ");
  await page.record([{ kind: "error", text: "private evidence", source: "SECRET" }]);
  const [found] = await page.value("search", { query: "demo pnpm" });
  assert.equal(found.text, "Run ＰＮＰＭ with lockfile");
  assert.deepEqual(await page.value("search", { query: "secret" }), []);
  await page.value("change", {
    scope: found.scope, version: 1, title: found.title, action: "archived", id: found.id,
  });
  assert.deepEqual(await page.value("search", { query: "ＤＥＭＯ pnpm" }), []);
});

test("small libraries can filter and export only visible memories without rewriting their text", async (context) => {
  const page = await setup(context);
  await page.add("Use ＰＮＰＭ");
  await page.add("Check tests", "global", "rule");
  await page.start();
  const filter = page.field("筛选本库");
  filter.value = "ｐｎｐｍ";
  filter.oninput();
  assert.equal(page.articles().length, 1);
  assert.match(page.articles()[0].textContent, /Use ＰＮＰＭ/u);
  await page.click("复制为 Markdown");
  assert.deepEqual(page.copies, ["- [决策] Use ＰＮＰＭ"]);
  page.field("记忆类型").value = "rule";
  page.field("记忆类型").onchange();
  assert.equal(page.articles().length, 0);
  await page.click("复制为 Markdown");
  assert.equal(page.copies.length, 1);
  assert.match(page.status(), /没有符合筛选/u);
  await page.click("刷新");
  assert.equal(page.field("筛选本库").value, "ｐｎｐｍ");
  await page.click("新建记忆库");
  page.field("项目或 Agent 名称").value = "Other";
  await page.click("创建记忆库");
  await page.click("全局记忆");
  assert.equal(page.field("筛选本库").value, "");
  assert.equal(page.articles().length, 2);
});

test("learning filters search all evidence, keys and review notes within the selected library", async (context) => {
  const page = await setup(context);
  await page.record([
    { kind: "correction", text: "Use pnpm", source: "review-1", pattern: "build.pnpm" },
    { kind: "correction", text: "Check lockfile", source: "review-2", pattern: "build.pnpm" },
    { kind: "suggestion", text: "Support a dry run", source: "feature-1", pattern: "cli.dry" },
    { kind: "rule", text: "Keep the lockfile", source: "rule-1" },
  ]);
  await page.record([{ kind: "error", text: "Other library", source: "other" }], "agent:Other");
  await page.start();
  await page.click("学习记录");
  const filter = page.field("搜索摘要、关联键、来源或处理备注");
  filter.value = "ＢＵＩＬＤ.ＰＮＰＭ REVIEW-1 lockfile";
  filter.oninput();
  assert.equal(page.articles().length, 1);
  assert.match(page.articles()[0].textContent, /来源数 2.*待复核 2/u);
  assert.match(page.articles()[0].textContent, /Check lockfile/u);
  const kind = page.field("记忆类型");
  assert.ok(kind.children.some((option) => option.value === "rule"));
  assert.ok(kind.children.some((option) => option.value === "decision"));
  assert.ok(kind.children.some((option) => option.value === "state"));
  kind.value = "suggestion";
  kind.onchange();
  assert.equal(page.articles().length, 0);
  kind.value = "correction";
  kind.onchange();
  await page.click("复核本组");
  page.field("处理备注或忽略原因（可选，仅本机）").value = "Reviewed offline";
  await page.click("忽略本组待复核项");
  await page.click("已复核 1");
  assert.equal(page.field("搜索摘要、关联键、来源或处理备注").value, filter.value);
  const reviewedFilter = page.field("搜索摘要、关联键、来源或处理备注");
  reviewedFilter.value = "OFFLINE review-1";
  reviewedFilter.oninput();
  assert.equal(page.articles().length, 1);
  await page.click("查看依据");
  assert.equal(page.articles().length, 2);
  assert.ok(page.articles().some((article) => article.textContent.includes("Use pnpm")));
  assert.ok(page.articles().every((article) => article.textContent.includes("Reviewed offline")));
  assert.deepEqual(await page.value("search", { query: "offline" }), []);
  assert.ok(!page.requests.some((request) => request.method === "preview"));
});

test("learning priority counts pending sources and breaks ties by latest occurrence", async (context) => {
  const page = await setup(context);
  await page.record(Array.from({ length: 4 }, (_, index) => ({
    kind: "error", text: "Older recurring error", source: `old-${index}`, pattern: "old",
  })));
  const [old] = await page.value("learnings", { scope: "global" });
  await page.value("ignore", { scope: "global", id: old.events[0].id });
  await page.record([
    { kind: "error", text: "Older recurring error", source: "old-again", pattern: "old" },
    { kind: "error", text: "Two pending sources", source: "new-1", pattern: "new" },
    { kind: "error", text: "Two pending sources", source: "new-2", pattern: "new" },
    { kind: "suggestion", text: "Latest single source", source: "latest" },
  ]);
  await page.start();
  await page.click("学习记录");
  const articles = page.articles();
  assert.equal(articles.length, 3);
  assert.match(articles[0].textContent, /Two pending sources/u);
  assert.match(articles[1].textContent, /Latest single source/u);
  assert.match(articles[2].textContent, /来源数 5.*待复核 1.*Older recurring error/u);
});

test("a stale editor keeps its draft, blocks retries and reloads only on explicit discard", async (context) => {
  const page = await setup(context);
  await page.add("Original decision");
  await page.start();
  await page.click("编辑");
  const input = page.field("写下需要记住的结论，最多 500 字");
  input.value = "My unsaved conclusion";
  await page.add("Saved in another page");
  await page.click("保存");
  assert.match(page.status(), /本次未保存.*草稿仍保留/u);
  assert.equal(input.value, "My unsaved conclusion");
  assert.equal((await page.value("read", { scope: "global" })).version, 2);
  await page.click("复制草稿");
  assert.deepEqual(page.copies, ["- [决策] My unsaved conclusion"]);
  const beforeRetry = page.requests.length;
  await page.click("保存");
  assert.equal(page.requests.length, beforeRetry);
  await page.click("放弃草稿并刷新");
  assert.ok(page.articles().some((article) => article.textContent.includes("Saved in another page")));
  assert.ok(page.articles().some((article) => article.textContent.includes("Original decision")));
  assert.ok(!page.articles().some((article) => article.textContent.includes("My unsaved conclusion")));
  await page.click("编辑");
  page.field("写下需要记住的结论，最多 500 字").value = "Reviewed latest version";
  await page.click("保存");
  assert.equal((await page.value("read", { scope: "global" })).version, 3);
});

test("validation errors leave a new memory editable without entering conflict recovery", async (context) => {
  const page = await setup(context);
  await page.start();
  await page.click("添加记忆");
  await page.click("保存");
  assert.match(page.status(), /请检查内容/u);
  assert.ok(!nodes(page.root).some((node) => node.textContent === "复制草稿"));
  page.field("写下需要记住的结论，最多 500 字").value = "Valid draft";
  await page.click("保存");
  const { items } = await page.value("read", { scope: "global" });
  assert.equal(items[0].text, "Valid draft");
  assert.equal(items[0].contentUpdated, items[0].updated);
});

for (const operation of ["提炼为本机记忆", "忽略本组待复核项"]) {
  test(`stale learning evidence preserves the conclusion and note during ${operation}`, async (context) => {
    const page = await setup(context);
    const entry = { kind: "correction", text: "Check tools", source: "first", pattern: "tools" };
    await page.record([entry]);
    await page.start();
    await page.click("学习记录");
    await page.click("复核本组");
    const conclusion = page.field("写下可复用的结论，最多 500 字");
    const note = page.field("处理备注或忽略原因（可选，仅本机）");
    conclusion.value = "Use the approved toolchain";
    note.value = "My review note";
    await page.record([{ ...entry, source: "second", text: "New evidence" }]);
    await page.click(operation);
    assert.match(page.status(), /本次未保存/u);
    assert.equal(conclusion.value, "Use the approved toolchain");
    assert.equal(note.value, "My review note");
    assert.equal((await page.value("read", { scope: "global" })).version, 0);
    const [pending] = await page.value("learnings", { scope: "global" });
    assert.ok(pending.events.every((event) => event.status === "pending"));
    await page.click("复制草稿");
    assert.deepEqual(page.copies, ["- [纠错] Use the approved toolchain\n\nMy review note"]);
    const beforeRetry = page.requests.length;
    await page.click("提炼为本机记忆");
    await page.click("忽略本组待复核项");
    assert.equal(page.requests.length, beforeRetry);
    await page.click("放弃草稿并刷新");
    await page.click("复核本组");
    assert.ok(page.articles().some((article) => article.textContent.includes("New evidence")));
    page.field("写下可复用的结论，最多 500 字").value = "Reviewed all sources";
    await page.click("提炼为本机记忆");
    assert.equal((await page.value("read", { scope: "global" })).items[0].text, "Reviewed all sources");
    assert.ok(!page.requests.some((request) => request.method === "preview"));
  });
}
