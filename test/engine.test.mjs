import assert from "node:assert/strict";
import { test } from "node:test";
import { extract, normalize, project, rank } from "../engine.mjs";

const day = 86_400_000;
const item = (overrides) => ({
  id: "a",
  kind: "decision",
  text: "x",
  seq: 0,
  helpful: 0,
  harmful: 0,
  pinned: false,
  archived: false,
  updated: 0,
  ...overrides,
});

test("normalize collapses whitespace and rejects bad input", () => {
  assert.deepEqual(normalize({ kind: "rule", text: "  a \n b " }), { kind: "rule", text: "a b" });
  assert.throws(() => normalize({ kind: "nope", text: "a" }), /invalid/);
  assert.throws(() => normalize({ kind: "rule", text: "   " }), /invalid/);
  assert.throws(() => normalize({ kind: "rule", text: "x".repeat(501) }), /invalid/);
  assert.throws(() => normalize({ kind: "rule", text: "<!-- group-memory:v1" }), /invalid/);
});

test("rank: rules never decay, others halve per period, pins and flags win/lose", () => {
  const now = 60 * day;
  const ranked = rank(
    [
      item({ id: "rule", kind: "rule", updated: 0 }),
      item({ id: "old", kind: "decision", updated: 0 }),
      item({ id: "pin", kind: "state", updated: 0, pinned: true }),
      item({ id: "bad", kind: "rule", harmful: 2, updated: now }),
      item({ id: "gone", kind: "rule", archived: true, updated: now }),
    ],
    0,
    now,
  );
  assert.deepEqual(
    ranked.map((entry) => entry.id),
    ["pin", "rule", "old", "bad", "gone"],
  );
  assert.equal(ranked[1].salience, 4);
  assert.equal(ranked[2].salience, 0.75);
  assert.equal(ranked.at(-1).active, false);
  assert.equal(ranked.at(-2).active, false);
});

test("rank: state decays with group progress", () => {
  const [fresh] = rank([item({ kind: "state", seq: 100 })], 100, 0);
  const [stale] = rank([item({ kind: "state", seq: 100 })], 260, 0);
  assert.equal(fresh.salience, 1.8);
  assert.ok(stale.salience < 0.45 && !stale.active);
});

test("rank keeps content age separate from the latest feedback time", () => {
  const now = 120 * day;
  const [old] = rank([item({ updated: now, contentUpdated: 0 })], 0, now);
  const [legacy] = rank([item({ updated: 0 })], 0, now);
  assert.equal(old.salience, legacy.salience);
  assert.equal(old.active, false);
});

test("extract finds labeled lines, skips code, duplicates and review prompts", () => {
  const messages = [
    { seq: 1, senderType: "user", content: "决策：使用 SQLite\n经验: 先写测试" },
    {
      seq: 2,
      senderType: "agent",
      content: "- **规则**：不要直接改生产\n```\n错误：在代码块里\n```\n    状态：缩进代码\n【纠错】旧接口已废弃",
    },
    { seq: 3, senderType: "agent", content: "Decision: ship v2" },
    { seq: 4, senderType: "system", content: "规则：系统消息" },
    { seq: 5, senderType: "agent", channel: "backstage", content: "规则：后台" },
    { seq: 6, senderType: "user", content: "[Memory review] 规则：提示词" },
    { seq: 7, senderType: "user", content: "决策：使用 sqlite" },
  ];
  const found = extract(messages, [{ text: "先写测试" }]);
  assert.deepEqual(
    found.map(({ kind, text, seq }) => [kind, text, seq]),
    [
      ["decision", "使用 sqlite", 7],
      ["decision", "ship v2", 3],
      ["rule", "不要直接改生产", 2],
      ["correction", "旧接口已废弃", 2],
    ],
  );
});

test("project publishes a managed section and round-trips user notes", () => {
  const scope = "group:00000000-0000-0000-0000-000000000000";
  const items = [item({ kind: "rule", text: "Keep it small" })];
  const base = { scope, items, lastSeq: 0, limit: 4096, chinese: false };
  const first = project({ ...base, content: "My notes\n" });
  assert.ok(first.changed && first.shown === 1);
  assert.match(first.next, /^My notes\n\n<!-- group-memory:v1:1:[a-f0-9]{64} -->\n- \[rule\] Keep it small\n<!-- group-memory:end -->$/u);
  const again = project({ ...base, content: first.next });
  assert.equal(again.changed, false);
  const removed = project({ ...base, content: first.next, remove: true });
  assert.equal(removed.next, "My notes\n");
  assert.throws(
    () => project({ ...base, content: first.next.replace("Keep", "Kept") }),
    /edited/,
  );
});

test("project respects the byte limit", () => {
  const scope = "group:00000000-0000-0000-0000-000000000000";
  const items = Array.from({ length: 30 }, (_, index) =>
    item({ id: String(index), kind: "rule", text: `${index} ${"x".repeat(200)}` }),
  );
  const plan = project({ scope, items, lastSeq: 0, limit: 1024, chinese: true, content: "" });
  assert.ok(plan.bytes <= 1024 && plan.shown > 0 && plan.shown < plan.total);
});
