import { execFile } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { check, isGroupEnvelope, isPrivateEnvelope } from "./engine.mjs";

const ROLE_SUMMARY_LINE_RE =
  /^-\s+\*\*([^*\n]+)\*\*\s+\(([a-z0-9][a-z0-9._-]{0,63})\)\s*\|\s*harness:\s*([^|\n]+)\|\s*status:\s*([^|\n]+)(?:\|\s*(.*))?$/iu;

/**
 * Parse CodexHost v0.71.0+ `<CODEXHOST_DATA_DIR>/cache/roles-summary.md` (PR #3661)
 * into a compact `slug -> displayName` record for enriching member role labels.
 */
export function parseRolesSummaryNames(rawText) {
  const out = {};
  if (typeof rawText !== "string" || !rawText.trim()) return out;
  for (const line of rawText.split(/\r?\n/u)) {
    const match = ROLE_SUMMARY_LINE_RE.exec(line.trim());
    if (!match) continue;
    const name = match[1].trim();
    const slug = match[2].trim().toLowerCase();
    if (slug && name) out[slug] = name;
  }
  return out;
}

export function readRolesSummaryNames(dataDir) {
  if (typeof dataDir !== "string" || basename(dirname(dataDir)) !== "host-extension-data") {
    return {};
  }
  const summaryPath = join(dirname(dirname(dataDir)), "cache", "roles-summary.md");
  try {
    const text = readFileSync(summaryPath, "utf8");
    if (Buffer.byteLength(text, "utf8") > 256 * 1024) return {};
    return parseRolesSummaryNames(text);
  } catch {
    return {};
  }
}

// The Host spawns this backend with its bundled Node and an environment allowlist that omits
// CODEXHOST_CLI_PATH, so the runtime path is what identifies the CLI shipped with this Host.
export function bundledCli(execPath) {
  const runtime = dirname(execPath);
  if (!/^node(?:\.exe)?$/iu.test(basename(execPath)) || basename(runtime) !== "runtime")
    return undefined;
  const payload = dirname(runtime);
  const contents = dirname(payload);
  return basename(payload) === "Resources" && basename(contents) === "Contents"
    ? join(contents, "MacOS", "codexhost")
    : join(payload, "bin", /\.exe$/iu.test(execPath) ? "codexhost.exe" : "codexhost");
}

export function resolveLauncherPath(env = process.env, execPath = process.execPath, exists = existsSync) {
  // CodexHost ExtensionBackendProcess explicitly forwards CODEXHOST_LAUNCHER_EXECUTABLE
  const launcherEnv = env?.CODEXHOST_LAUNCHER_EXECUTABLE?.trim();
  if (launcherEnv && exists(launcherEnv)) return launcherEnv;
  const configured = env?.CODEXHOST_CLI_PATH?.trim();
  if (configured && exists(configured)) return configured;
  const bundled = bundledCli(execPath);
  if (bundled && exists(bundled)) return bundled;
  const installed =
    process.platform === "darwin"
      ? [
          "/Applications/codexhost.app/Contents/MacOS/codexhost",
          ...(env?.HOME
            ? [join(env.HOME, "Applications/codexhost.app/Contents/MacOS/codexhost")]
            : []),
        ]
      : process.platform === "win32" && env?.LOCALAPPDATA
        ? [join(env.LOCALAPPDATA, "Programs", "codexhost", "bin", "codexhost.exe")]
        : process.platform === "linux"
          ? [
              "/usr/local/bin/codexhost",
              ...(env?.HOME ? [join(env.HOME, ".local/bin/codexhost")] : []),
            ]
          : [];
  return installed.find((path) => exists(path)) ?? "codexhost";
}

function launcher() {
  return resolveLauncherPath(process.env, process.execPath, existsSync);
}

function run(dataDir, args, input = "") {
  check(basename(dirname(dataDir)) === "host-extension-data", "cli");
  const options = {
    env: { ...process.env, CODEXHOST_DATA_DIR: dirname(dirname(dataDir)) },
    timeout: 7500,
    maxBuffer: 4 * 1024 * 1024,
    windowsHide: true,
  };
  return new Promise((resolve, reject) => {
    const child = execFile(
      launcher(),
      [...args, "--format", "json"],
      options,
      (error, output, stderr) => {
        if (error) {
          const code = /CONFLICT|version mismatch/iu.test(stderr)
            ? "conflict"
            : /UTF-8 bytes/u.test(stderr)
              ? "full"
              : "cli";
          reject(new Error(code));
          return;
        }
        try {
          resolve(JSON.parse(output));
        } catch {
          reject(new Error("cli"));
        }
      },
    );
    child.stdin.on("error", () => reject(new Error("cli")));
    child.stdin.end(input);
  });
}

export function threadId(raw) {
  check(typeof raw === "string", "thread");
  let trimmed = raw.trim();
  // Support CodexHost Web / Desktop Shell session route links (`/?session=<encodedId>`)
  if (/^(?:https?:\/\/[^/\s]+)?\/\?.*session=/iu.test(trimmed)) {
    try {
      const parsed = new URL(trimmed.startsWith("/") ? `http://localhost${trimmed}` : trimmed);
      const sessionParam = parsed.searchParams.get("session");
      if (sessionParam) trimmed = sessionParam.trim();
    } catch {
      check(false, "thread");
    }
  }
  const linked = /^(?:codex:\/\/threads\/|thread:\/\/)/u.test(trimmed);
  let body = linked ? trimmed.replace(/^(?:codex:\/\/threads\/|thread:\/\/)/u, "") : trimmed;
  if (linked) {
    const queryIndex = body.indexOf("?");
    if (queryIndex !== -1) {
      const params = new URLSearchParams(body.slice(queryIndex + 1));
      const hostId = params.get("hostId");
      check(!hostId || hostId === "local", "thread");
      body = body.slice(0, queryIndex);
    }
    // CodexHost 0.56+ percent-encodes the opaque ID in generated links; bare IDs stay literal.
    try {
      body = decodeURIComponent(body);
    } catch {
      check(false, "thread");
    }
  }
  check(
    /^[^\s/?#\u0000-\u001f\u007f-][^\s/?#\u0000-\u001f\u007f]{0,255}$/u.test(body) &&
      !/^(?:web-remote:|remote-control:|remote:|peer:)/u.test(body),
    "thread",
  );
  return body;
}

export async function readThread(dataDir, raw) {
  const id = threadId(raw);
  const result = await run(dataDir, ["thread", "read", id, "--view", "messages"]);
  check(result.threadId === id && Array.isArray(result.turns), "cli");
  // Group member Threads carry whispers inside the wake envelope, and the reply to one is private too.
  const turns = result.turns.filter(
    (turn) => !turn.messages.some(({ text }) => isGroupEnvelope(text) && isPrivateEnvelope(text)),
  );
  return turns.flatMap((turn) =>
    turn.messages.map(({ text, role }) => ({
      content: text,
      senderType: role,
      seq: turn.turnNumber,
    })),
  );
}

export async function groupCli(dataDir, { action, roomId, content, expectedVersion }) {
  if (action === "list") return run(dataDir, ["group", "list"]);
  check(typeof roomId === "string" && /^[a-f0-9-]{36}$/iu.test(roomId) && !roomId.startsWith("-"));
  if (action === "status") {
    const result = await run(dataDir, ["group", "read", roomId, "--limit", "1"]);
    const lastSeq = Number.isSafeInteger(result?.lastSeq)
      ? result.lastSeq
      : Number.isSafeInteger(result?.totalSeq)
        ? result.totalSeq
        : undefined;
    check(result?.roomId === roomId && Number.isSafeInteger(lastSeq), "cli");
    return { ...result, roomId: result.roomId, lastSeq };
  }
  if (action === "messages/read") return run(dataDir, ["group", "read", roomId, "--limit", "50"]);
  if (action === "memory/read") return run(dataDir, ["group", "memory", "read", roomId]);
  check(
    action === "memory/update" && Number.isSafeInteger(expectedVersion) && expectedVersion >= 0,
  );
  check(typeof content === "string" && Buffer.byteLength(content) <= 262144);
  const args = ["group", "memory", "update", roomId, "--expected-version", String(expectedVersion)];
  return content.trim()
    ? run(dataDir, [...args, "--content-file", "-"], `${content}\n`)
    : run(dataDir, [...args, "--clear"]);
}
