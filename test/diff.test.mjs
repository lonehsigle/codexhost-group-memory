import assert from "node:assert/strict";
import { test } from "node:test";
import { diffSnapshots } from "../diff.mjs";

test("diffSnapshots identifies added, modified and removed entries across versions", () => {
  const prev = [
    { id: "keep", kind: "rule", text: "Keep tests fast", pinned: false, archived: false, helpful: 0, harmful: 0, updated: 10 },
    { id: "edit", kind: "decision", text: "Use npm", pinned: false, archived: false, helpful: 0, harmful: 0, updated: 10 },
    { id: "drop", kind: "state", text: "Deploy pending", pinned: false, archived: false, helpful: 0, harmful: 0, updated: 10 },
  ];
  const next = [
    { id: "keep", kind: "rule", text: "Keep tests fast", pinned: false, archived: false, helpful: 0, harmful: 0, updated: 10 },
    { id: "edit", kind: "rule", text: "Use pnpm", pinned: true, archived: false, helpful: 1, harmful: 0, updated: 20, contentUpdated: 20 },
    { id: "new", kind: "pattern", text: "Run pack verification", pinned: false, archived: false, helpful: 0, harmful: 0, updated: 20 },
  ];
  const delta = diffSnapshots(prev, next);
  assert.deepEqual(delta.added.map((item) => item.id), ["new"]);
  assert.deepEqual(delta.removed.map((item) => item.id), ["drop"]);
  assert.equal(delta.changed.length, 1);
  assert.equal(delta.changed[0].after.id, "edit");
  assert.deepEqual(
    delta.changed[0].fields.sort(),
    ["contentUpdated", "helpful", "kind", "pinned", "text"],
  );

  const empty = diffSnapshots(prev, prev);
  assert.deepEqual(empty, { added: [], changed: [], removed: [] });
});
