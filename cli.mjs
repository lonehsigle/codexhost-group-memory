import { execFile } from "node:child_process";
import { existsSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { check } from "./engine.mjs";

function launcher() {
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
          const code = /CONFLICT/u.test(stderr)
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
  const id = raw.trim().replace(/^(?:codex:\/\/threads\/|thread:\/\/)/u, "");
  check(/^[\w][\w.:-]{0,255}$/u.test(id) && !id.startsWith("web-remote:"), "thread");
  return id;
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
  if (action === "status") return run(dataDir, ["group", "status", roomId]);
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
