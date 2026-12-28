import { createHash } from "node:crypto";
import { hasSecrets } from "./secrets.mjs";

const weights = { rule: 4, correction: 3.6, decision: 3, error: 2.8, pattern: 2.4, state: 1.8 };
const kinds = {
  规则: "rule",
  纠错: "correction",
  决策: "decision",
  错误: "error",
  经验: "pattern",
  状态: "state",
  建议: "suggestion",
};
const labels = Object.fromEntries(Object.entries(kinds).map(([label, kind]) => [kind, label]));
const digest = (text) => createHash("sha256").update(text).digest("hex");
const marker = "<!-- group-memory:";
const ending = `${marker}end -->`;

export function check(condition, code = "invalid") {
  if (!condition) throw new Error(code);
}

export function normalize({ kind, text }) {
  check(typeof text === "string" && typeof kind === "string" && Object.hasOwn(weights, kind));
  const summary = text.replace(/\s+/gu, " ").trim();
  check(summary.length > 0 && summary.length <= 500 && !summary.includes(marker));
  check(!/[\u0000-\u001f]/u.test(summary));
  return { kind, text: summary };
}

export function rank(items, lastSeq, now = Date.now()) {
  return items
    .map((item) => {
      const { kind, helpful, harmful, pinned, updated, seq } = item;
      const age = Math.max(0, now - (item.contentUpdated ?? updated)) / 86_400_000;
      const elapsed = seq ? Math.max(0, lastSeq - seq) : 0;
      const periods = kind === "rule" ? 0 : kind === "state" ? age / 3 + elapsed / 40 : age / 30;
      const weight = weights[kind] + 1.6 * Math.log1p(helpful) - 2.8 * harmful;
      const flagged = !pinned && harmful >= 2 && harmful > helpful;
      const score = pinned ? 1000 + Math.max(0, weight) : Math.max(0.05, weight) * 0.5 ** periods;
      const salience = flagged || item.archived ? 0 : Math.round(score * 100) / 100;
      const active = salience >= 0.45;
      const ageDays = Math.floor(age);
      const stale = !item.archived && !flagged && !active;
      return { ...item, salience, active, ageDays, flagged, stale };
    })
    .sort((left, right) => right.salience - left.salience || right.updated - left.updated);
}

// Quoted selections travel as a prefix block: heading, guidance, JSON payload, request header.
// The JSON may quote the closing tag, so a multi-line block only ends on a line of its own.
function stripAnnotations(content) {
  return content.replace(
    /^\s*(?:# Response annotations:[\s\S]*?\n)?<response-annotations>(?:\r?\n[\s\S]*?\r?\n<\/response-annotations>|[^\r\n]*?<\/response-annotations>)(?:\s*## My request(?: for Codex)?:[ \t]*(?=\r?\n|$))?/u,
    "",
  );
}

/** Wake envelope injected into a member Thread: shared memory, roster and other members' messages. */
export const isGroupEnvelope = (text) =>
  typeof text === "string" && /^\s*<codexhost_group\s/u.test(text);
export const isPrivateEnvelope = (text) => /<msg\s[^>]*\sprivate="true"/u.test(text);

// CodexHost 0.52+ records answered member questions as `interactionAnswer` on a user message.
// Answers are never shortened; only a long prompt is, so the pair fits one memory entry.
function answeredQuestions({ items }) {
  if (!Array.isArray(items)) return [];
  const results = [];
  for (const item of items) {
    if (typeof item?.prompt !== "string" || !Array.isArray(item.answers)) continue;
    const answer = item.answers.filter((value) => typeof value === "string" && value.trim()).join("、");
    const room = 500 - answer.length - 3;
    const prompt = item.prompt.replace(/\s+/gu, " ").trim();
    if (!answer || !prompt || room < Math.min(prompt.length, 20)) continue;
    const short =
      prompt.length <= room
        ? prompt
        : `${prompt.slice(0, room - 1).replace(/[\ud800-\udbff]$/u, "")}…`;
    results.push(`${short} → ${answer}`);
  }
  return results;
}

export function extract(messages, items, occurrences = false) {
  const seen = new Set(occurrences ? [] : items.map((item) => item.text.toLowerCase()));
  const results = [];
  const add = (kind, value, seq) => {
    const text = value.replace(/\s+/gu, " ").trim();
    const key = occurrences ? `${seq}:${kind}:${text.toLowerCase()}` : text.toLowerCase();
    if (
      !text ||
      text.length > 500 ||
      text.includes(marker) ||
      /[\u0000-\u001f]/u.test(text) ||
      seen.has(key)
    )
      return;
    seen.add(key);
    results.push({ kind, text, seq });
  };
  for (const message of [...messages].sort((left, right) => right.seq - left.seq)) {
    if (message.senderType !== "agent" && message.senderType !== "user") continue;
    if (message.systemNotice) continue;
    if (message.senderType === "user" && message.schedule) continue;
    if (
      (message.channel ?? "public") !== "public" ||
      message.private === true ||
      (Array.isArray(message.visibleToMemberIds) && message.visibleToMemberIds.length > 0) ||
      typeof message.content !== "string"
    )
      continue;
    if (isGroupEnvelope(message.content)) continue;
    if (message.interactionAnswer) {
      // `content` is a plain-text copy of the same answers.
      for (const text of answeredQuestions(message.interactionAnswer)) {
        add("decision", text, message.seq);
        if (results.length === 50) return results;
      }
      continue;
    }
    const body = stripAnnotations(message.content).replace(/^(?:[ \t]*\r?\n)+/u, "");
    if (!body.trim() || body.startsWith("[Memory review]") || body.trim() === "[[NO_REPLY]]")
      continue;
    let fence = "";
    for (const line of body.split(/\r?\n/u)) {
      const opener = line.match(/^\s*(`{3,}|~{3,})(.*)$/u);
      if (opener) {
        if (!fence) fence = opener[1];
        else if (opener[1].startsWith(fence) && !opener[2].trim()) fence = "";
        continue;
      }
      if (fence || /^(?: {4}|\t)/u.test(line)) continue;
      const match = line
        .trim()
        .match(
          /^(?:[-*+]\s+|\d+[.)]\s*)?(?:\*\*)?[【\[]?(规则|纠错|决策|错误|经验|状态|建议|rule|correction|decision|error|pattern|state|suggestion)(?:[】\]]\s*[:：]?|(?:\*\*)?[:：])(?:\*\*)?\s*(.+)$/iu,
        );
      if (!match) continue;
      const kind = kinds[match[1]] ?? match[1].toLowerCase();
      if (!occurrences && kind === "suggestion") continue;
      add(kind, match[2], message.seq);
      if (results.length === 50) return results;
    }
  }
  return results;
}

function splitNotes(content, scope) {
  const start = content.indexOf(marker);
  if (start === -1) return { before: content, after: "" };
  const end = content.indexOf(ending);
  const header = content.slice(start).match(/^<!-- group-memory:v1:([0-2]):([a-f0-9]{64}) -->\n/u);
  check(header && end > start && content.indexOf(marker, start + 1) === end, "edited");
  const body = content.slice(start + header[0].length, end);
  const after = content.slice(end + ending.length);
  const gap = Number(header[1]);
  check(!after.includes(marker) && digest(scope + body) === header[2], "edited");
  const before = content.slice(0, start);
  return {
    before: gap && before.endsWith("\n".repeat(gap)) ? before.slice(0, -gap) : before,
    after,
  };
}

export function project({ scope, items, lastSeq, content, limit, chinese, remove }) {
  check(scope.startsWith("group:") && typeof content === "string");
  check(Number.isInteger(limit) && limit >= 1024 && limit <= 262144);
  const { before, after } = splitNotes(content, scope);
  const gap = !before || before.endsWith("\n\n") ? "" : before.endsWith("\n") ? "\n" : "\n\n";
  const wrap = (body) =>
    `${gap}${marker}v1:${gap.length}:${digest(scope + body)} -->\n${body}${ending}`;
  const candidates = rank(items, lastSeq).filter((item) => item.active);
  const lines = [];
  let secretCount = 0;
  let bytes = Buffer.byteLength(before + wrap("") + after);
  if (!remove) {
    for (const item of candidates) {
      const line = `- [${chinese ? labels[item.kind] : item.kind}] ${item.text}\n`;
      const size = Buffer.byteLength(line);
      if (bytes + size > limit) continue;
      bytes += size;
      lines.push(line);
      if (hasSecrets(item.text)) secretCount++;
    }
    check(lines.length || !candidates.length, "full");
  }
  const document = before + (lines.length ? wrap(lines.join("")) : "") + after;
  const next = document.trim() ? document : "";
  check(Buffer.byteLength(next) <= limit, "full");
  return {
    next,
    shown: lines.length,
    total: candidates.length,
    bytes: Buffer.byteLength(next),
    changed: next !== content,
    secretCount,
  };
}
