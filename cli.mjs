import { execFile } from "node:child_process";
import { existsSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { check } from "./engine.mjs";

function launcher() {
  const configured = process.env.CODEXHOST_CLI_PATH?.trim();
  if (configured && existsSync(configured)) return configured;
  const installed =
    process.platform === "darwin"
      ? [
          "/Applications/codexhost.app/Contents/MacOS/codexhost",
          ...(process.env.HOME
            ? [join(process.env.HOME, "Applications/codexhost.app/Contents/MacOS/codexhost")]
            : []),
        ]
      : process.platform === "win32" && process.env.LOCALAPPDATA
        ? [join(process.env.LOCALAPPDATA, "Programs", "codexhost", "bin", "codexhost.exe")]
        : process.platform === "linux"
          ? [
              "/usr/local/bin/codexhost",
              ...(process.env.HOME ? [join(process.env.HOME, ".local/bin/codexhost")] : []),
            ]
          : [];
  return installed.find((path) => existsSync(path)) ?? "codexhost";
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
  const trimmed = raw.trim();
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
  }
  check(
    /^[\w][\w.:-]{0,255}$/u.test(body) &&
      !/^(?:web-remote:|remote-control:|remote:)/u.test(body),
    "thread",
  );
  return body;
}

export async function readThread(dataDir, raw) {
  const id = threadId(raw);
  const result = await run(dataDir, ["thread", "read", id, "--view", "messages"]);
  check(result.threadId === id && Array.isArray(result.turns), "cli");
  return result.turns.flatMap((turn) =>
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
