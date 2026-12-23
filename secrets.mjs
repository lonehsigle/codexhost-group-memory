// Zero-dependency, browser- and Node-compatible credential & secret detection.
// Never mutates stored memory silently; callers surface warnings or offer explicit redaction.

const patterns = [
  {
    type: "private_key",
    regex: /-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----[\s\S]*?(?:-----END [A-Z0-9 ]*PRIVATE KEY-----|$)/gu,
  },
  {
    type: "anthropic_key",
    regex: /\bsk-ant-[a-zA-Z0-9_-]{20,}\b/gu,
  },
  {
    type: "openai_key",
    regex: /\bsk-(?:proj-|live-|test-)?[a-zA-Z0-9_-]{20,}\b/gu,
  },
  {
    type: "github_token",
    regex: /\b(?:ghp|gho|ghu|ghs|ghr)_[a-zA-Z0-9]{20,}\b|\bgithub_pat_[a-zA-Z0-9_]{22,}\b/gu,
  },
  {
    type: "aws_access_key",
    regex: /\b(?:AKIA|ASIA)[0-9A-Z]{16}\b/gu,
  },
  {
    type: "slack_token",
    regex: /\bxox[baprs]-[0-9a-zA-Z-]{10,}\b/gu,
  },
  {
    type: "bearer_token",
    regex: /\b(?:Authorization\s*:\s*)?Bearer\s+[a-zA-Z0-9._~+/=-]{20,}\b/giu,
  },
  {
    type: "url_secret",
    regex: /([?&](?:api[_-]?key|access[_-]?token|token|secret|password|passwd)=)(?!\[REDACTED:[a-z_]+\])([^&\s#]{8,})/giu,
    replace: "$1[REDACTED:url_secret]",
  },
  {
    type: "url_credentials",
    regex: /(\bhttps?:\/\/[^/\s:@]+:)(?!\[REDACTED:[a-z_]+\])([^/\s@]{6,})(@)/giu,
    replace: "$1[REDACTED:url_credentials]$3",
  },
  {
    type: "assigned_secret",
    regex:
      /(\b(?:api[_-]?key|secret[_-]?key|access[_-]?token|auth[_-]?token|private[_-]?key|password|passwd)\s*[:=]\s*["']?)(?!\[REDACTED:[a-z_]+\])([a-zA-Z0-9._~+/=-]{12,})(["']?)/giu,
    replace: "$1[REDACTED:assigned_secret]$3",
  },
  {
    // Answered member questions: "Enter the API key → value". Prose answers have spaces or no digit.
    type: "answered_secret",
    regex:
      /((?:api[ _-]?key|token|secret|password|passwd|密码|口令|密钥|令牌)[^→\n]{0,200}→\s*)(?!\[REDACTED:)(?=[\x21-\x7e]*\d)([\x21-\x7e]{8,})(?=\s*$)/gimu,
    replace: "$1[REDACTED:answered_secret]",
  },
];

export function detectSecrets(text) {
  if (typeof text !== "string" || !text) return [];
  const found = [];
  for (const { type, regex } of patterns) {
    regex.lastIndex = 0;
    if (regex.test(text)) found.push(type);
  }
  return found;
}

export function hasSecrets(text) {
  return detectSecrets(text).length > 0;
}

export function redactSecrets(text) {
  if (typeof text !== "string" || !text) return "";
  let next = text;
  for (const { type, regex, replace } of patterns) {
    regex.lastIndex = 0;
    next = next.replace(regex, replace ?? `[REDACTED:${type}]`);
  }
  return next;
}
