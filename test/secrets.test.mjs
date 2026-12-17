import assert from "node:assert/strict";
import { test } from "node:test";
import { detectSecrets, hasSecrets, redactSecrets } from "../secrets.mjs";

const fakeAnthropic = ["sk", "ant", "api03", "a".repeat(24)].join("-");
const fakeOpenAI = ["sk", "proj", "b".repeat(24)].join("-");
const fakeGitHub = ["ghp", "c".repeat(36)].join("_");
const fakeGitHubPat = ["github", "pat", "11ABCDEFG", "d".repeat(24)].join("_");
const fakeAws = "AKIA" + "0123456789ABCDEF";
const fakeSlack = ["xoxb", "1234567890", "e".repeat(12)].join("-");
const fakeBearer = "Authorization: Bearer " + "f".repeat(28);
const fakeUrlSecret = "https://example.com/hook?api_key=" + "g".repeat(16);
const fakeUrlCred = "https://alice:" + "h".repeat(10) + "@git.example.com/repo.git";
const fakeAssigned = "password=" + "j".repeat(16);
const fakePem = "-----BEGIN RSA " + "PRIVATE KEY-----\n" + "K".repeat(24) + "\n-----END RSA " + "PRIVATE KEY-----";

test("detectSecrets flags high-confidence credential patterns and avoids ordinary text", () => {
  const cases = [
    [`Use ${fakeAnthropic} for tests`, "anthropic_key"],
    [`Key is ${fakeOpenAI}`, "openai_key"],
    [`Token ${fakeGitHub}`, "github_token"],
    [`Fine-grained ${fakeGitHubPat}`, "github_token"],
    [`AWS key ${fakeAws}`, "aws_access_key"],
    [`Slack ${fakeSlack}`, "slack_token"],
    [fakeBearer, "bearer_token"],
    [fakeUrlSecret, "url_secret"],
    [fakeUrlCred, "url_credentials"],
    [fakeAssigned, "assigned_secret"],
    [fakePem, "private_key"],
  ];

  for (const [sample, expectedType] of cases) {
    const detected = detectSecrets(sample);
    assert.ok(detected.includes(expectedType), `expected ${expectedType} for: ${sample}`);
    assert.equal(hasSecrets(sample), true);
  }

  for (const safe of [
    "本项目统一使用 pnpm 安装依赖",
    "Decision: prefer SQLite WAL mode for concurrent reads",
    "Run node --test test/*.test.mjs before packing",
    "See https://github.com/lonehsigle/codexhost-group-memory for docs",
  ]) {
    assert.deepEqual(detectSecrets(safe), []);
    assert.equal(hasSecrets(safe), false);
  }
});

test("redactSecrets replaces detected credentials cleanly while preserving surrounding text", () => {
  const raw = `Connect ${fakeUrlCred}?token=tokenValue987654321 with ${fakeGitHub}`;
  const redacted = redactSecrets(raw);
  assert.equal(hasSecrets(redacted), false);
  assert.match(redacted, /\[REDACTED:url_credentials\]/u);
  assert.match(redacted, /\[REDACTED:url_secret\]/u);
  assert.match(redacted, /\[REDACTED:github_token\]/u);
  assert.match(redacted, /^Connect https:\/\/alice:/u);
});
