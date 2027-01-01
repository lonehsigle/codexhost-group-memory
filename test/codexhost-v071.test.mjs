import assert from "node:assert/strict";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

import {
  parseRolesSummaryNames,
  readRolesSummaryNames,
  resolveLauncherPath,
  threadId,
} from "../cli.mjs";
import { createGroups } from "../groups.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, "..");

test("manifest.json v1.8.0 fits CodexHost v0.71+ summary budget", async () => {
  const manifest = JSON.parse(await readFile(path.join(rootDir, "manifest.json"), "utf8"));
  assert.equal(manifest.version, "1.8.0");
  assert.equal("permissions" in manifest, false);
  assert.ok(manifest.description["zh-CN"].length <= 160);
});

test("cli.mjs resolves CODEXHOST_LAUNCHER_EXECUTABLE, parses Web session routes, and rejects peer: thread IDs", () => {
  const resolved = resolveLauncherPath(
    { CODEXHOST_LAUNCHER_EXECUTABLE: "/custom/bin/codexhost", CODEXHOST_CLI_PATH: "/other/bin/codexhost" },
    "/usr/bin/node",
    (p) => p === "/custom/bin/codexhost",
  );
  assert.equal(resolved, "/custom/bin/codexhost");

  assert.equal(threadId("/?session=thr-local-123"), "thr-local-123");
  assert.equal(threadId("http://127.0.0.1:4399/?session=codex%3Athr-abc-1"), "codex:thr-abc-1");
  assert.throws(() => threadId("peer:host-b:thr-9"), /thread/);
  assert.throws(() => threadId("/?session=peer%3Ahost-b%3Athr-9"), /thread/);
});

test("cli.mjs and groups.mjs enrich member roleName from v0.71.0 cache/roles-summary.md and filter peer: members", async () => {
  const tmpRoot = await mkdtemp(path.join(os.tmpdir(), "gm-v18-"));
  const dataDir = path.join(tmpRoot, "host-extension-data", "group-memory");
  const cacheDir = path.join(tmpRoot, "cache");
  await mkdir(dataDir, { recursive: true });
  await mkdir(cacheDir, { recursive: true });

  const summary = [
    "# Roles summary (read-only)",
    "",
    "- **产品架构师** (architect) | harness: codex | status: 已安装 | 负责系统架构与拆解",
  ].join("\n");
  await writeFile(path.join(cacheDir, "roles-summary.md"), summary, "utf8");

  try {
    assert.deepEqual(parseRolesSummaryNames(summary), { architect: "产品架构师" });
    const names = readRolesSummaryNames(dataDir);
    assert.equal(names.architect, "产品架构师");

    const roomId = "44444444-5555-4666-8777-888888888888";
    const api = { hostTarget: "desktop", signal: new AbortController().signal };
    const invoke = async (method, args) => {
      if (method === "rolesSummary") return names;
      if (method === "group" && args.action === "list") {
        return {
          rooms: [
            {
              roomId,
              title: "v0.71 Memory Room",
              leaderMemberId: "m-1",
              lastSeq: 5,
              members: [
                { memberId: "m-1", handle: "arch", displayName: "Arch", threadId: "thr-1", status: "active", roleSlug: "architect" },
                { memberId: "m-peer", handle: "remote", displayName: "Peer", threadId: "peer:host-2:thr-9", status: "active", roleSlug: "architect" },
              ],
            },
          ],
        };
      }
      throw new Error(`Unexpected call: ${method}`);
    };

    const groups = createGroups(api, invoke);
    const list = await groups.list();
    assert.equal(list.length, 1);
    assert.equal(list[0].members.length, 1);
    assert.equal(list[0].members[0].roleName, "产品架构师");
  } finally {
    await rm(tmpRoot, { recursive: true, force: true });
  }
});
