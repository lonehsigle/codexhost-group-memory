import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { test } from "node:test";
import { activate } from "../backend.mjs";
import { parseLearnings } from "../learning-import.mjs";
import { mount } from "../page.mjs";

const markdown = `## [LRN-20261213-001] correction
**Status**: resolved
### Summary
首次安装误用了 npm
### Details
private details
### Metadata
- Pattern-Key: build.pnpm
### Resolution
- **Notes**: private note
---
## [LRN-20261213-002] correction
### Summary
更新依赖时再次用了 npm
### Metadata
- Pattern-Key: build.pnpm`;

function setup(context, seed) {
  const dataDir = mkdtempSync(join(tmpdir(), "group-memory-learnings-"));
  if (seed) {
    const database = new DatabaseSync(join(dataDir, "memory.sqlite"));
    seed(database);
    database.close();
  }
  const handlers = new Map();
  const start = () => activate({ dataDir, handle: (method, fn) => handlers.set(method, fn) });
  let dispose = start();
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
  const restart = () => {
    dispose();
    dispose = start();
  };
  return { call, value, restart };
}

test("paste reads only the three supported summaries and explicit keys, excluding code and logs", () => {
  const entries = parseLearnings(`${markdown}
## [ERR-20261213-A7B] build
### Summary
Build failed
### Error
\`\`\`
## [LRN-20261213-003] correction
### Summary
private output
\`\`\`
### Context
private context
## [FEAT-20261213-004] checks
### Requested Capability
Check lockfiles
### User Context
private request`.replaceAll("\n", "\r\n"));
  assert.deepEqual(entries, [
    { kind: "correction", source: "LRN-20261213-001", text: "首次安装误用了 npm", pattern: "build.pnpm" },
    { kind: "correction", source: "LRN-20261213-002", text: "更新依赖时再次用了 npm", pattern: "build.pnpm" },
    { kind: "error", source: "ERR-20261213-A7B", text: "Build failed", pattern: "" },
    { kind: "suggestion", source: "FEAT-20261213-004", text: "Check lockfiles", pattern: "" },
  ]);
  for (const invalid of ["", "## [ERR-20261213-001] foo\n### Error\nlog", `${markdown}\n`.repeat(26), "x".repeat(65537)])
    assert.throws(() => parseLearnings(invalid), /importInvalid/u);
});

test("distinct sources survive restart and promote only the reviewed conclusion once", async (context) => {
  const { value, call, restart } = setup(context);
  const scope = "global";
  const entries = parseLearnings(markdown);
  assert.deepEqual(await value("record", { scope, entries }), { added: 2 });
  restart();
  assert.deepEqual(await value("record", { scope, entries }), { added: 0 });
  assert.deepEqual(await value("read", { scope }), { version: 0, items: [] });
  assert.deepEqual(await value("history", { scope }), []);
  assert.deepEqual(await value("search", { query: "npm" }), []);
  const topics = await value("learnings", { scope });
  assert.equal(topics.length, 1);
  const { events } = topics[0];
  assert.equal(events.length, 2);
  assert.ok(events.every((event) => event.status === "pending"));
  const promote = {
    scope, title: "Global", action: "promote", version: 0, id: events[0].id,
    kind: "rule", text: "本项目统一用 pnpm 安装依赖", note: "private resolution",
  };
  assert.deepEqual(await value("change", promote), { version: 1 });
  assert.equal((await call("change", promote)).error, "conflict");
  assert.deepEqual(await value("record", { scope, entries }), { added: 0 });
  const { items } = await value("read", { scope });
  assert.equal(items.length, 1);
  assert.ok(items[0].hasLearnings);
  const matches = await value("search", { query: "pnpm" });
  assert.deepEqual(matches.map((item) => item.text), [promote.text]);
  const history = await value("history", { scope, version: 1 });
  assert.doesNotMatch(JSON.stringify({ items, matches, history }), /LRN-|误用|再次|private|build\.pnpm/u);
  const [decided] = await value("learnings", { scope });
  for (const event of decided.events) {
    assert.equal(event.status, "promoted");
    assert.equal(event.version, 1);
    assert.equal(event.memoryId, items[0].id);
    assert.equal(event.note, promote.note);
  }
  await value("record", { scope, entries: [{ ...entries[0], source: "review-3" }] });
  const [again] = await value("learnings", { scope });
  assert.deepEqual(again.events.map((event) => event.status), ["pending", "promoted", "promoted"]);
  const revision = {
    ...promote, version: 1, id: again.events[0].id, replace: items[0].id, text: "安装依赖用 pnpm install",
  };
  await value("change", revision);
  const revised = await value("read", { scope });
  assert.equal(revised.items.length, 1);
  assert.equal(revised.items[0].id, items[0].id);
  assert.equal(revised.items[0].text, revision.text);
  assert.equal((await value("history", { scope, version: 1 }))[0].text, promote.text);
  await value("change", { scope, version: 2, title: "Global", action: "restore", restore: 0 });
  assert.deepEqual(await value("search", { query: "pnpm" }), []);
  assert.deepEqual(await value("record", { scope, entries }), { added: 0 });
  assert.equal((await value("learnings", { scope }))[0].events[0].version, 2);
});

test("manual findings group by scope, kind and normalized text, with independent decisions", async (context) => {
  const { value, call } = setup(context);
  const scope = "project:Demo";
  const other = "agent:Demo";
  const entries = [
    { kind: "error", source: "issue-1", text: "Test   FAILED" },
    { kind: "error", source: "issue-2", text: "test failed" },
    { kind: "suggestion", source: "issue-3", text: "test failed" },
  ];
  for (const library of [scope, other]) {
    await value("change", { scope: library, title: "Demo", version: 0, action: "create" });
    await value("record", { scope: library, entries });
  }
  const groups = await value("learnings", { scope });
  assert.deepEqual(groups.map((group) => group.events.length), [2, 1]);
  const id = groups[0].events[0].id;
  assert.equal((await call("ignore", { scope: other, id })).error, "conflict");
  await value("ignore", { scope, id, note: "One-off" });
  assert.equal((await call("ignore", { scope, id })).error, "conflict");
  assert.deepEqual(await value("record", { scope, entries }), { added: 0 });
  const [ignored, suggestion] = await value("learnings", { scope });
  assert.ok(ignored.events.every((event) => event.status === "ignored" && event.note === "One-off"));
  assert.equal(suggestion.events[0].status, "pending");
  assert.equal((await value("learnings", { scope: other }))[0].events[0].status, "pending");
  assert.deepEqual(await value("read", { scope }), { version: 1, items: [] });
  assert.deepEqual(await value("search", { query: "failed" }), []);
});

test("source conflicts, stale evidence and invalid revisions roll back as a unit", async (context) => {
  const { call, value } = setup(context);
  const scope = "global";
  const [first, second] = parseLearnings(markdown);
  await value("record", { scope, entries: [first] });
  const id = (await value("learnings", { scope }))[0].events[0].id;
  const conflict = await call("record", { scope, entries: [second, { ...first, text: "changed" }] });
  assert.equal(conflict.error, "sourceUsed");
  assert.deepEqual(await value("record", { scope, entries: [second] }), { added: 1 });
  const change = { scope, title: "Global", action: "promote", id, version: 0, text: "rule", kind: "rule" };
  assert.equal((await call("ignore", { scope, id })).error, "conflict");
  assert.equal((await call("change", change)).error, "conflict");
  assert.deepEqual(await value("history", { scope }), []);
  await value("change", { ...change, action: "add", entries: [change] });
  const [item] = (await value("read", { scope })).items;
  const latest = (await value("learnings", { scope }))[0].events[0];
  const fresh = { ...change, id: latest.id, version: 1 };
  assert.equal((await call("change", fresh)).error, "duplicate");
  assert.equal((await call("change", { ...fresh, text: "new", replace: item.id })).error, "conflict");
  assert.equal((await call("change", { ...fresh, text: "new", version: 0 })).error, "conflict");
  assert.equal((await value("read", { scope })).items[0].text, "rule");
  assert.ok((await value("learnings", { scope }))[0].events.every((event) => event.status === "pending"));
});

test("invalid batches and a full library never consume pending evidence", async (context) => {
  const { call, value } = setup(context);
  const scope = "global";
  const [valid] = parseLearnings(markdown);
  for (const invalid of [
    { source: " " }, { pattern: "x".repeat(101) }, { text: "<!-- group-memory:bad -->" },
    { kind: "unknown" }, { seq: -1 },
  ]) {
    const entries = [valid, { ...valid, ...invalid }];
    assert.equal((await call("record", { scope, entries })).error, "invalid");
  }
  assert.deepEqual(await value("learnings", { scope }), []);
  await value("record", { scope, entries: [valid] });
  const [group] = await value("learnings", { scope });
  for (let version = 0; version < 10; version++) {
    const entries = Array.from({ length: 50 }, (_, index) => ({
      kind: "rule", text: `entry-${version}-${index}`,
    }));
    await value("change", { scope, title: "Global", version, action: "add", entries });
  }
  const result = await call("change", {
    scope, title: "Global", version: 10, action: "promote", id: group.events[0].id,
    kind: "rule", text: "Over capacity",
  });
  assert.equal(result.error, "capacity");
  assert.equal((await value("read", { scope })).version, 10);
  assert.deepEqual(await value("learnings", { scope }), [group]);
});

test("v1.1.0 snapshots remain readable and restorable alongside a new review", async (context) => {
  const scope = "project:Legacy";
  const old = {
    id: "existing", kind: "rule", text: "Old note", source: "session", seq: 1,
    helpful: 1, harmful: 0, updated: 1, pinned: false, archived: false,
  };
  const { value, restart } = setup(context, (database) => {
    database.exec(`CREATE TABLE snapshots (
      scope TEXT NOT NULL, version INTEGER NOT NULL, title TEXT NOT NULL,
      updated INTEGER NOT NULL, action TEXT NOT NULL, items TEXT NOT NULL,
      PRIMARY KEY(scope, version)
    )`);
    database.prepare("INSERT INTO snapshots VALUES (?, 7, 'Legacy', 1, 'add', ?)")
      .run(scope, JSON.stringify([old]));
  });
  assert.equal((await value("read", { scope })).items[0].helpful, 1);
  await value("record", { scope, entries: parseLearnings(markdown) });
  const [group] = await value("learnings", { scope });
  await value("change", {
    scope, title: "Legacy", version: 7, action: "promote", id: group.events[0].id,
    kind: "rule", text: "New note",
  });
  restart();
  assert.equal((await value("read", { scope })).items.length, 2);
  assert.deepEqual(await value("history", { scope, version: 7 }), [old]);
  await value("change", { scope, title: "Legacy", version: 8, action: "restore", restore: 7 });
  assert.deepEqual(await value("history", { scope, version: 9 }), [old]);
  assert.equal((await value("search", { query: "Legacy Old" }))[0].source, "session");
});

test("learning mode retains distinct public occurrences while group projection stays opt-in", async (context) => {
  const { call, value } = setup(context);
  const roomId = "00000000-0000-0000-0000-000000000000";
  const scope = `group:${roomId}`;
  const message = { roomId, senderType: "user", content: "纠错：private detail" };
  const messages = [
    { ...message, seq: 1 },
    { ...message, seq: 2, content: "纠错：private detail\n纠错：private detail\n建议：check" },
    { ...message, seq: 3, channel: "backstage" },
    { ...message, seq: 4, senderType: "system" },
    { ...message, seq: 5, content: "```\n纠错：in code\n```" },
  ];
  const original = await value("review", { scope, messages });
  assert.deepEqual(original, [{ kind: "correction", seq: 2, source: "", text: "private detail" }]);
  const entries = await value("review", { scope, messages, occurrences: true });
  assert.deepEqual(entries.map((entry) => entry.seq), [2, 2, 1]);
  const other = "group:11111111-1111-1111-1111-111111111111";
  assert.equal((await call("record", { scope: other, entries })).error, "invalid");
  assert.deepEqual(await value("learnings", { scope: other }), []);
  assert.deepEqual(await value("learnings", { scope }), []);
  assert.deepEqual(await value("record", { scope, entries }), { added: 3 });
  assert.deepEqual(await value("record", { scope, entries }), { added: 0 });
  const preview = { scope, lastSeq: 5, limit: 4096, content: "User notes", version: 0 };
  assert.equal((await value("preview", preview)).next, "User notes");
  const [group, suggestion] = await value("learnings", { scope });
  assert.deepEqual(group.events.map((event) => event.seq).sort(), [1, 2]);
  assert.equal(suggestion.kind, "suggestion");
  await value("change", {
    scope, version: 0, title: "Room", action: "promote", id: group.events[0].id,
    kind: "rule", text: "Public conclusion", note: "private note",
  });
  assert.equal((await call("preview", preview)).error, "conflict");
  const plan = await value("preview", { ...preview, version: 1 });
  assert.equal(plan.shown, 1);
  assert.match(plan.next, /\[rule\] Public conclusion/u);
  assert.doesNotMatch(plan.next, /private|check|00000000|#1|#2/u);
  assert.equal((await value("learnings", { scope }))[1].events[0].status, "pending");
});

test("the page previews pasted entries locally and never publishes on promotion", async (context) => {
  const { call, value } = setup(context);
  const roomId = "00000000-0000-0000-0000-000000000000";
  const scope = `group:${roomId}`;
  const groupActions = [];
  const requests = [];
  const createElement = (tag) => ({
    tag, children: [], dataset: {}, classList: { add() {}, remove() {} },
    append(...nodes) { this.children.push(...nodes); },
    replaceChildren(...nodes) { this.children = nodes; },
    setAttribute(key, attribute) { this[key] = attribute; },
    focus() {},
  });
  globalThis.document = Object.assign(new EventTarget(), { createElement });
  const root = createElement("root");
  const stop = mount(root, {
    signal: new AbortController().signal, locale: "zh-CN", hostTarget: "desktop",
    onLocaleChange: () => () => {},
    backend: {
      async invoke(method, params) {
        if (method === "group") {
          groupActions.push(params.action);
          return { value: { rooms: [{ roomId, title: "Example" }] } };
        }
        requests.push({ method, params });
        return call(method, params);
      },
    },
  });
  context.after(() => {
    stop();
    delete globalThis.document;
  });
  await new Promise((resolve) => setImmediate(resolve));
  const nodes = (node) => [node, ...node.children.filter((child) => child.tag).flatMap(nodes)];
  const click = async (label) => {
    const button = nodes(root).find((node) => node.tag === "button" &&
      (node.textContent ?? node.children[0]) === label);
    assert.ok(button && !button.disabled, `Missing or disabled: ${label}`);
    await button.onclick();
  };
  await click("Example");
  await click("学习记录");
  await click("粘贴 self-improvement 条目");
  nodes(root).find((node) => node.tag === "textarea").value = markdown;
  const beforePreview = requests.length;
  await click("预览条目");
  assert.equal(requests.length, beforePreview);
  const selectAll = nodes(root).find((node) => node.type === "checkbox");
  selectAll.checked = true;
  selectAll.onchange();
  await click("加入待复核 (2)");
  assert.deepEqual(await value("search", { query: "npm" }), []);
  await click("复核本组");
  nodes(root).find((node) => node.tag === "textarea").value = "Use pnpm";
  await click("提炼为本机记忆");
  await click("查看依据");
  assert.equal((await value("read", { scope })).items[0].text, "Use pnpm");
  assert.doesNotMatch(JSON.stringify(requests), /private details|private note/u);
  assert.deepEqual(groupActions, ["list"]);
  assert.ok(!requests.some((request) => request.method === "preview"));
});
