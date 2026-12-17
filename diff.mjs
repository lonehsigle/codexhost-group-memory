// Pure snapshot diff helper shared by UI history inspection and tests.

export function diffSnapshots(previousItems = [], nextItems = []) {
  const before = new Map(previousItems.map((item) => [item.id, item]));
  const after = new Map(nextItems.map((item) => [item.id, item]));
  const added = [];
  const removed = [];
  const changed = [];

  for (const item of nextItems) {
    const prev = before.get(item.id);
    if (!prev) {
      added.push(item);
      continue;
    }
    const fields = [];
    if (prev.kind !== item.kind) fields.push("kind");
    if (prev.text !== item.text) fields.push("text");
    if (Boolean(prev.pinned) !== Boolean(item.pinned)) fields.push("pinned");
    if (Boolean(prev.archived) !== Boolean(item.archived)) fields.push("archived");
    if ((prev.helpful ?? 0) !== (item.helpful ?? 0)) fields.push("helpful");
    if ((prev.harmful ?? 0) !== (item.harmful ?? 0)) fields.push("harmful");
    if ((prev.contentUpdated ?? prev.updated) !== (item.contentUpdated ?? item.updated)) {
      fields.push("contentUpdated");
    }
    if (fields.length) changed.push({ before: prev, after: item, fields });
  }

  for (const item of previousItems) {
    if (!after.has(item.id)) removed.push(item);
  }

  return { added, changed, removed };
}
