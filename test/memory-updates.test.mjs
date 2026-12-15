import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { test } from "node:test";
import { activate } from "../backend.mjs";

function setup(context) {
  const dataDir = mkdtempSync(join(tmpdir(), "group-memory-updates-"));
  const old = {
    id: "old", kind: "decision", text: "An old decision", source: "legacy", seq: 1,
    helpful: 0, harmful: 0, updated: Date.now() - 120 * 86_400_000,
    pinned: false, archived: false,
  };
  const database = new DatabaseSync(join(dataDir, "memory.sqlite"));
  database.exec(`CREATE TABLE snapshots (
    scope TEXT NOT NULL, version INTEGER NOT NULL, title TEXT NOT NULL,
    updated INTEGER NOT NULL, action TEXT NOT NULL, items TEXT NOT NULL,
    PRIMARY KEY(scope, version)
  )`);
  database.prepare("INSERT INTO snapshots VALUES ('global', 7, 'Global', ?, 'add', ?)")
    .run(old.updated, JSON.stringify([old]));
  database.close();
  const handlers = new Map();
  const start = () => activate({ dataDir, handle: (method, handler) => handlers.set(method, handler) });
  let dispose = start();
  context.after(() => {
    dispose();
    rmSync(dataDir, { recursive: true, force: true });
  });
  const value = async (method, params) => {
    const response = await handlers.get(method)(params);
    assert.equal(response.error, undefined);
    return response.value;
  };
  const restart = () => {
    dispose();
    dispose = start();
  };
  return { value, old, restart };
}

test("feedback and pin/archive toggles preserve legacy content age across restart and restore", async (context) => {
  const { value, old, restart } = setup(context);
  let version = 7;
  assert.equal((await value("read", { scope: "global" })).items[0].active, false);
  for (const action of ["helpful", "harmful", "pinned", "pinned", "archived", "archived"]) {
    ({ version } = await value("change", { scope: "global", title: "Global", version, action, id: old.id }));
    const [saved] = await value("history", { scope: "global", version });
    assert.equal(saved.contentUpdated, old.updated);
  }
  restart();
  assert.equal((await value("read", { scope: "global" })).items[0].active, false);
  await value("change", { scope: "global", title: "Global", version, action: "restore", restore: 7 });
  const [restored] = await value("history", { scope: "global", version: version + 1 });
  assert.deepEqual(restored, old);
});

test("editing a conclusion renews content age without modifying its historical snapshot", async (context) => {
  const { value, old } = setup(context);
  await value("change", {
    scope: "global", title: "Global", version: 7, action: "edit", id: old.id,
    kind: "decision", text: "A newly reviewed decision",
  });
  const [saved] = await value("history", { scope: "global", version: 8 });
  assert.equal(saved.contentUpdated, saved.updated);
  assert.ok(saved.contentUpdated > old.updated);
  assert.equal((await value("read", { scope: "global" })).items[0].active, true);
  assert.deepEqual(await value("history", { scope: "global", version: 7 }), [old]);
});
