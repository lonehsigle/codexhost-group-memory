import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, test } from "node:test";
import { activate } from "../backend.mjs";

let directory;
let dispose;
const handlers = new Map();
const call = (method, params) => handlers.get(method)(params);
const value = async (method, params) => {
  const response = await call(method, params);
  assert.equal(response.error, undefined, `${method} failed: ${response.error}`);
  return response.value;
};

before(() => {
  directory = mkdtempSync(join(tmpdir(), "group-memory-"));
  dispose = activate({ dataDir: directory, handle: (method, fn) => handlers.set(method, fn) });
});

after(() => {
  dispose();
  rmSync(directory, { recursive: true, force: true });
});

test("change uses optimistic versions and keeps history", async () => {
  const scope = "global";
  const add = (version, text) =>
    call("change", {
      scope,
      version,
      title: "Global",
      action: "add",
      entries: [{ kind: "rule", text }],
    });
  assert.deepEqual((await add(0, "first")).value, { version: 1 });
  assert.equal((await add(0, "stale")).error, "conflict");
  assert.equal((await add(1, "FIRST")).error, "duplicate");
  assert.deepEqual((await add(1, "second")).value, { version: 2 });

  const { items, version } = await value("read", { scope });
  assert.equal(version, 2);
  assert.deepEqual(items.map((entry) => entry.text).sort(), ["first", "second"]);

  const versions = await value("history", { scope });
  assert.deepEqual(versions.map((entry) => entry.version), [2, 1, 0]);
  await value("change", { scope, version: 2, title: "Global", action: "restore", restore: 1 });
  assert.equal((await value("read", { scope })).items.length, 1);
});

test("project libraries are created explicitly and searchable", async () => {
  const scope = "project:Demo";
  await value("change", { scope, version: 0, title: "Demo", action: "create" });
  await value("change", {
    scope,
    version: 1,
    title: "Demo",
    action: "add",
    entries: [{ kind: "pattern", text: "Run tests before release" }],
  });
  const scopes = await value("scopes");
  assert.ok(scopes.some((entry) => entry.scope === scope));
  const results = await value("search", { query: "demo release" });
  assert.equal(results.length, 1);
  assert.equal(results[0].scope, scope);
});

test("feedback, pin, archive and delete", async () => {
  const scope = "agent:Reviewer";
  await value("change", {
    scope,
    version: 0,
    title: "Reviewer",
    action: "add",
    entries: [{ kind: "decision", text: "Prefer small PRs" }],
  });
  let { items, version } = await value("read", { scope });
  const id = items[0].id;
  for (const action of ["helpful", "pinned", "archived"])
    ({ version } = await value("change", { scope, version, title: "Reviewer", action, id }));
  ({ items } = await value("read", { scope }));
  assert.equal(items[0].helpful, 1);
  assert.equal(items[0].pinned, true);
  assert.equal(items[0].archived, true);
  assert.equal(items[0].salience, 0);
  assert.equal((await value("search", { query: "small" })).length, 0);
  await value("change", { scope, version, title: "Reviewer", action: "delete", id });
  assert.equal((await value("read", { scope })).items.length, 0);
});

test("invalid scopes and review inputs are rejected", async () => {
  assert.equal((await call("read", { scope: "nope" })).error, "invalid");
  const group = "group:00000000-0000-0000-0000-000000000000";
  const other = { seq: 1, roomId: "11111111-1111-1111-1111-111111111111", senderType: "user", content: "规则：x" };
  assert.equal((await call("review", { scope: group, messages: [other] })).error, "invalid");
  assert.equal((await call("review", { scope: group, thread: "abc" })).error, "thread");
});
