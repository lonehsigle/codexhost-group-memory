import { randomUUID } from "node:crypto";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { groupCli, readRolesSummaryNames, readThread, threadId } from "./cli.mjs";
import { check, extract, normalize, project, rank } from "./engine.mjs";
import { createLearnings } from "./learnings.mjs";
import { matchesTerms, scoreSearchMatch, searchTerms } from "./query.mjs";

const errors = new Set([
  "invalid",
  "conflict",
  "duplicate",
  "capacity",
  "full",
  "edited",
  "cli",
  "thread",
  "sourceUsed",
]);

function validateScope(scope) {
  check(
    typeof scope === "string" &&
      /^(?:global|(?:project|agent):[^\u0000-\u001f]{1,120}|group:[a-f0-9-]{36})$/iu.test(scope),
  );
}

function edit(items, { action, id, entries, ...input }, now) {
  if (action === "add") {
    check(Array.isArray(entries) && entries.length > 0 && entries.length <= 50);
    check(items.length + entries.length <= 500, "capacity");
    for (const entry of entries) {
      const seq = Number.isSafeInteger(entry.seq) && entry.seq > 0 ? entry.seq : 0;
      const source = typeof entry.source === "string" ? entry.source.slice(0, 256) : "";
      items.push({
        ...normalize(entry),
        id: randomUUID(),
        seq,
        source,
        helpful: 0,
        harmful: 0,
        updated: now,
        contentUpdated: now,
        pinned: false,
        archived: false,
      });
    }
  } else {
    const item = items.find((entry) => entry.id === id);
    check(item);
    item.contentUpdated ??= item.updated;
    if (action === "edit") Object.assign(item, normalize(input), { contentUpdated: now });
    else if (action === "verify") {
      check(!item.archived);
      item.contentUpdated = now;
      if (Number.isSafeInteger(input.seq) && input.seq > 0) item.seq = input.seq;
    } else if (action === "helpful" || action === "harmful") item[action]++;
    else if (action === "pinned" || action === "archived") item[action] = !item[action];
    else if (action === "delete") items.splice(items.indexOf(item), 1);
    else check(false);
    item.updated = now;
  }
  check(new Set(items.map((item) => item.text.toLowerCase())).size === items.length, "duplicate");
}

export function activate(ctx) {
  const database = new DatabaseSync(join(ctx.dataDir, "memory.sqlite"));
  try {
    database.exec("PRAGMA journal_mode = WAL; PRAGMA busy_timeout = 5000;");
  } catch {
    // Fallback cleanly if WAL is unavailable on the underlying filesystem.
  }
  database.exec(`
    CREATE TABLE IF NOT EXISTS snapshots (
      scope TEXT NOT NULL, version INTEGER NOT NULL, title TEXT NOT NULL,
      updated INTEGER NOT NULL, action TEXT NOT NULL, items TEXT NOT NULL,
      PRIMARY KEY(scope, version)
    );
    CREATE VIEW IF NOT EXISTS latest AS
      SELECT * FROM snapshots WHERE (scope, version) IN
      (SELECT scope, max(version) FROM snapshots GROUP BY scope);
  `);
  const current = database.prepare(
    "SELECT version, items FROM snapshots WHERE scope = ? ORDER BY version DESC LIMIT 1",
  );
  const snapshot = database.prepare("SELECT items FROM snapshots WHERE scope = ? AND version = ?");
  const save = database.prepare("INSERT INTO snapshots VALUES (?, ?, ?, ?, ?, ?)");
  const prune = database.prepare("DELETE FROM snapshots WHERE scope = ? AND version <= ?");
  const history =
    database.prepare(`SELECT version, updated, action, json_array_length(items) AS count
    FROM snapshots WHERE scope = ? ORDER BY version DESC`);
  const learnings = createLearnings(database);

  function read(scope, expected) {
    validateScope(scope);
    const row = current.get(scope);
    const version = row?.version ?? 0;
    check(expected === undefined || expected === version, "conflict");
    return { version, items: row ? JSON.parse(row.items) : [] };
  }

  function register(method, operation) {
    ctx.handle(method, async (params) => {
      try {
        return { value: await operation(params ?? {}) };
      } catch (error) {
        return { error: errors.has(error.message) ? error.message : "failed" };
      }
    });
  }

  function write(method, operation) {
    register(method, (params) => {
      validateScope(params.scope);
      database.exec("BEGIN IMMEDIATE");
      try {
        const result = operation(params);
        database.exec("COMMIT");
        return result;
      } catch (error) {
        database.exec("ROLLBACK");
        throw error;
      }
    });
  }

  register("scopes", () =>
    database.prepare("SELECT scope, title FROM latest ORDER BY updated DESC").all(),
  );
  register("read", ({ scope, lastSeq = 0 }) => {
    const { version, items } = read(scope);
    const linked = learnings.links(scope);
    for (const item of items) if (linked.has(item.id)) item.hasLearnings = true;
    return { version, items: rank(items, lastSeq) };
  });
  register("learnings", ({ scope }) => {
    validateScope(scope);
    return learnings.list(scope);
  });
  write("record", ({ scope, entries }) => learnings.record(scope, entries));
  write("ignore", (params) => {
    learnings.resolve(params);
    return { ignored: true };
  });
  write("change", (params) => {
    const { scope, version, title, action, restore } = params;
    check(
      Number.isSafeInteger(version) &&
        version >= 0 &&
        typeof title === "string" &&
        title.trim() &&
        title.length <= 500,
    );
    const now = Date.now();
    let { items } = read(scope, version);
    const next = version + 1;
    if (action === "create") {
      check(version === 0 && /^(?:project|agent):/u.test(scope), "conflict");
    } else if (action === "restore") {
      const row = snapshot.get(scope, restore);
      check(row && restore < version, "conflict");
      items = JSON.parse(row.items);
    } else if (action === "archiveInactive") {
      const lastSeq = Number.isSafeInteger(params.lastSeq) && params.lastSeq >= 0 ? params.lastSeq : 0;
      const inactiveIds = new Set(
        rank(items, lastSeq, now)
          .filter((entry) => !entry.archived && !entry.active)
          .map((entry) => entry.id),
      );
      if (!inactiveIds.size) return { version, archivedCount: 0 };
      for (const item of items) {
        if (!inactiveIds.has(item.id)) continue;
        item.contentUpdated ??= item.updated;
        item.archived = true;
        item.updated = now;
      }
      if (!version) save.run(scope, 0, title, now, "initial", "[]");
      save.run(scope, next, title, now, action, JSON.stringify(items));
      prune.run(scope, next - 50);
      return { version: next, archivedCount: inactiveIds.size };
    } else if (action === "promote") {
      const { kind, text, replace } = params;
      if (replace !== undefined) {
        check(items.some((item) => item.id === replace && !item.archived), "conflict");
        edit(items, { action: "edit", id: replace, kind, text }, now);
      } else {
        edit(items, { action: "add", entries: [{ kind, text }] }, now);
      }
      learnings.resolve(params, replace ?? items.at(-1).id, next);
    } else {
      edit(items, params, now);
    }
    if (!version) save.run(scope, 0, title, now, "initial", "[]");
    save.run(scope, next, title, now, action, JSON.stringify(items));
    prune.run(scope, next - 50);
    return { version: next };
  });
  register("history", ({ scope, version }) => {
    validateScope(scope);
    if (version === undefined) return history.all(scope);
    const row = snapshot.get(scope, version);
    check(row, "conflict");
    return JSON.parse(row.items);
  });
  register("search", ({ query, kind, scope }) => {
    check(typeof query === "string" && query.trim() && query.length <= 200);
    if (kind !== undefined && kind !== "") {
      check(
        typeof kind === "string" &&
          ["rule", "correction", "decision", "error", "pattern", "state"].includes(kind),
      );
    }
    if (scope !== undefined && scope !== "") validateScope(scope);
    const terms = searchTerms(query);
    const now = Date.now();
    const scored = [];
    const rows =
      scope !== undefined && scope !== ""
        ? database.prepare("SELECT scope, title, items FROM latest WHERE scope = ?").all(scope)
        : database.prepare("SELECT scope, title, items FROM latest ORDER BY updated DESC").all();
    for (const { scope: rowScope, title, items } of rows) {
      const ranked = rank(JSON.parse(items), 0, now);
      for (const item of ranked) {
        if (item.archived) continue;
        if (kind && item.kind !== kind) continue;
        if (!matchesTerms([title, item.text], terms)) continue;
        const relevance = scoreSearchMatch(
          {
            title,
            text: item.text,
            salience: item.salience,
            pinned: item.pinned,
            active: item.active,
          },
          terms,
          query,
        );
        scored.push({
          relevance,
          salience: item.salience,
          updated: item.updated ?? 0,
          result: { scope: rowScope, title, ...item },
        });
      }
    }
    scored.sort(
      (left, right) =>
        right.relevance - left.relevance ||
        right.salience - left.salience ||
        right.updated - left.updated,
    );
    return scored.slice(0, 100).map((entry) => entry.result);
  });
  register("review", async ({ scope, thread, text, messages, occurrences = false }) => {
    const { items } = read(scope);
    const group = scope.startsWith("group:");
    if (text !== undefined) {
      check(thread === undefined && typeof text === "string" && text.length <= 65536);
      const raw = [{ seq: 1, senderType: "user", content: text }];
      const source = "paste";
      return extract(raw, items, occurrences).map((entry) => ({ ...entry, source }));
    }
    if (thread !== undefined) {
      check(!group, "thread");
      messages = await readThread(ctx.dataDir, thread);
    }
    check(Array.isArray(messages));
    if (thread === undefined) check(messages.length <= 50);
    if (group) check(messages.every((message) => `group:${message.roomId}` === scope));
    if (occurrences) {
      const source = group ? scope : threadId(thread);
      return extract(messages, items, true).map((entry) => ({ ...entry, source }));
    }
    return extract(messages, items).map((entry) => ({ ...entry, source: thread || "" }));
  });
  register("preview", (params) => {
    const { scope, version } = params;
    check(Number.isSafeInteger(version));
    return project({ ...params, items: read(scope, version).items });
  });
  register("group", (params) => groupCli(ctx.dataDir, params));
  register("rolesSummary", () => readRolesSummaryNames(ctx.dataDir));
  return () => database.close();
}
