import { check, normalize } from "./engine.mjs";

function label(value, limit) {
  check(typeof value === "string" && value.length <= limit && !/[\u0000-\u001f]/u.test(value));
  return value.trim();
}

function occurrence(entry) {
  check(entry && typeof entry === "object");
  const { kind, seq = 0 } = entry;
  const { text } = normalize({ kind: kind === "suggestion" ? "pattern" : kind, text: entry.text });
  const source = label(entry.source, 256);
  const pattern = label(entry.pattern ?? "", 100);
  check(source && Number.isSafeInteger(seq) && seq >= 0);
  const topic = JSON.stringify([kind, pattern ? "key" : "text", (pattern || text).toLowerCase()]);
  return { kind, text, source, seq, pattern, topic };
}

export function createLearnings(database) {
  database.exec(`
    CREATE TABLE IF NOT EXISTS learning_events (
      id INTEGER PRIMARY KEY, scope TEXT NOT NULL, topic TEXT NOT NULL,
      kind TEXT NOT NULL, pattern TEXT NOT NULL, text TEXT NOT NULL,
      source TEXT NOT NULL, seq INTEGER NOT NULL, created INTEGER NOT NULL,
      status TEXT NOT NULL DEFAULT 'pending', reviewed INTEGER, note TEXT,
      memoryId TEXT, version INTEGER,
      UNIQUE(scope, topic, source, seq)
    );
    CREATE UNIQUE INDEX IF NOT EXISTS learning_refs ON learning_events(scope, source) WHERE seq = 0;
  `);
  const manual = database.prepare(`SELECT topic, text FROM learning_events
    WHERE scope = ? AND source = ? AND seq = 0`);
  const message = database.prepare(`SELECT topic, text FROM learning_events
    WHERE scope = ? AND topic = ? AND source = ? AND seq = ?`);
  const insert = database.prepare(`INSERT INTO learning_events
    (scope, topic, kind, pattern, text, source, seq, created) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`);
  const events = database.prepare("SELECT * FROM learning_events WHERE scope = ? ORDER BY id DESC");
  const pending = database.prepare(`SELECT topic FROM learning_events AS entry
    WHERE scope = ? AND id = ? AND status = 'pending' AND id = (
      SELECT max(id) FROM learning_events WHERE scope = entry.scope AND topic = entry.topic
    )`);
  const linked = database.prepare(`SELECT DISTINCT memoryId FROM learning_events
    WHERE scope = ? AND memoryId IS NOT NULL`);
  const lastMemory = database.prepare(`SELECT memoryId FROM learning_events
    WHERE scope = ? AND topic = ? AND memoryId IS NOT NULL ORDER BY id DESC LIMIT 1`);
  const decide = database.prepare(`UPDATE learning_events
    SET status = ?, reviewed = ?, note = ?, memoryId = ?, version = ?
    WHERE scope = ? AND topic = ? AND status = 'pending'`);

  function record(scope, entries) {
    check(Array.isArray(entries) && entries.length > 0 && entries.length <= 50);
    let added = 0;
    for (const entry of entries) {
      const { kind, text, source, seq, pattern, topic } = occurrence(entry);
      if (seq && scope.startsWith("group:")) check(source === scope);
      const found = seq ? message.get(scope, topic, source, seq) : manual.get(scope, source);
      if (found) {
        check(found.topic === topic && found.text.toLowerCase() === text.toLowerCase(), "sourceUsed");
        continue;
      }
      insert.run(scope, topic, kind, pattern, text, source, seq, Date.now());
      added++;
    }
    return { added };
  }

  function list(scope) {
    const groups = new Map();
    for (const { topic, kind, pattern, ...event } of events.iterate(scope)) {
      if (!groups.has(topic)) groups.set(topic, { kind, pattern, events: [] });
      groups.get(topic).events.push(event);
    }
    return [...groups.values()].sort((left, right) => right.events.length - left.events.length);
  }

  function resolve({ scope, id, note = "", replace }, memoryId = null, version = null) {
    check(Number.isSafeInteger(id));
    const row = pending.get(scope, id);
    check(row, "conflict");
    if (replace !== undefined)
      check(replace === memoryId && lastMemory.get(scope, row.topic)?.memoryId === replace, "conflict");
    const status = memoryId ? "promoted" : "ignored";
    decide.run(status, Date.now(), label(note, 300), memoryId, version, scope, row.topic);
  }

  function links(scope) {
    return new Set(linked.all(scope).map((entry) => entry.memoryId));
  }

  return { record, list, resolve, links };
}
