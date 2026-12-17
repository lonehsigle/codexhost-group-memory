function category(type, title) {
  if (type === "ERR") return "error";
  if (type === "FEAT") return "suggestion";
  return title.trim().toLowerCase() === "correction" ? "correction" : "pattern";
}

export function parseLearnings(markdown) {
  if (typeof markdown !== "string" || markdown.length > 65536) throw new Error("importInvalid");
  const entries = [];
  let entry;
  let section = "";
  let fence = "";
  for (const line of markdown.split(/\r?\n/u)) {
    const marker = line.match(/^\s*(`{3,}|~{3,})(.*)$/u);
    if (marker) {
      if (!fence) fence = marker[1];
      else if (marker[1].startsWith(fence) && !marker[2].trim()) fence = "";
      continue;
    }
    if (fence || /^(?: {4}|\t)/u.test(line)) continue;
    const title = line.match(/^## +\[((LRN|ERR|FEAT)-\d{8}-[A-Z0-9]{3,8})\] +(.+)$/iu);
    if (title) {
      const kind = category(title[2].toUpperCase(), title[3]);
      entry = { source: title[1].toUpperCase(), kind, text: "", pattern: "" };
      entries.push(entry);
      section = "";
    } else if (/^(?:#{1,2} |---\s*$)/u.test(line)) {
      entry = undefined;
    } else if (entry && line.startsWith("### ")) {
      section = line.slice(4).trim().toLowerCase();
    } else if (entry && section === "metadata") {
      const key = line.match(/^- +Pattern-Key: *(.+)/iu);
      if (key) entry.pattern = key[1].trim();
    } else if (
      entry && !entry.text && line.trim() &&
      section === (entry.kind === "suggestion" ? "requested capability" : "summary")
    ) {
      entry.text = line.replace(/\s+/gu, " ").trim();
    }
  }
  if (
    !entries.length || entries.length > 50 ||
    entries.some(({ text, pattern }) => !text || text.length > 500 || pattern.length > 100)
  )
    throw new Error("importInvalid");
  return entries;
}
