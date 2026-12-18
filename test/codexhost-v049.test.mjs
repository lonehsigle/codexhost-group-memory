import assert from "node:assert/strict";
import { chmodSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { groupCli, threadId } from "../cli.mjs";
import { extract } from "../engine.mjs";
import { createGroups } from "../groups.mjs";

const ROOM_ID = "11111111-2222-3333-4444-555555555555";

test("threadId accepts local thread:// queries and rejects remote hosts or prefixes", () => {
  assert.equal(threadId("thr_local_01"), "thr_local_01");
  assert.equal(threadId("codex://threads/thr_local_02"), "thr_local_02");
  assert.equal(threadId("thread://thr_local_03"), "thr_local_03");
  assert.equal(threadId("thread://thr_local_04?hostId=local"), "thr_local_04");
  assert.equal(threadId("thread://thr_local_05?tab=chat&hostId=local"), "thr_local_05");
  assert.equal(threadId("codex://threads/thr_local_06?hostId=local"), "thr_local_06");

  for (const rejected of [
    "thread://thr_remote_01?hostId=peer-01",
    "thread://thr_remote_02?hostId=remote:peer-01",
    "web-remote:thr_01",
    "remote-control:thr_02",
    "remote:thr_03",
    "thread://remote:thr_04",
    "thread://remote-control:thr_05",
    "thr_raw?hostId=local",
  ]) {
    assert.throws(() => threadId(rejected), /thread/u, `Expected rejection for ${rejected}`);
  }
});

test("groupCli uses CODEXHOST_CLI_PATH and maps group read --limit 1 for status", async () => {
  const root = mkdtempSync(join(tmpdir(), "group-memory-v049-cli-"));
  const dataDir = join(root, "host-extension-data", "group-memory");
  mkdirSync(dataDir, { recursive: true });
  const fakeCli = join(root, "fake-codexhost.mjs");
  const argsLog = join(root, "args.json");
  writeFileSync(
    fakeCli,
    `#!/usr/bin/env node
import { writeFileSync } from "node:fs";
const args = process.argv.slice(2);
writeFileSync(${JSON.stringify(argsLog)}, JSON.stringify(args));
if (args[0] === "group" && args[1] === "read") {
  process.stdout.write(JSON.stringify({ roomId: args[2], messages: [], totalSeq: 42 }));
  process.exit(0);
}
if (args[0] === "group" && args[1] === "memory" && args[2] === "update") {
  process.stderr.write("version mismatch while updating memory\\n");
  process.exit(1);
}
process.stderr.write("unexpected args: " + args.join(" ") + "\\n");
process.exit(1);
`,
  );
  chmodSync(fakeCli, 0o755);

  const previous = process.env.CODEXHOST_CLI_PATH;
  process.env.CODEXHOST_CLI_PATH = fakeCli;
  try {
    const status = await groupCli(dataDir, { action: "status", roomId: ROOM_ID });
    assert.equal(status.roomId, ROOM_ID);
    assert.equal(status.lastSeq, 42);
    assert.equal(status.totalSeq, 42);

    const recorded = JSON.parse(
      (await import("node:fs")).readFileSync(argsLog, "utf8"),
    );
    assert.deepEqual(recorded, ["group", "read", ROOM_ID, "--limit", "1", "--format", "json"]);

    await assert.rejects(
      () =>
        groupCli(dataDir, {
          action: "memory/update",
          roomId: ROOM_ID,
          content: "决策：冲突测试",
          expectedVersion: 1,
        }),
      /conflict/u,
    );
  } finally {
    if (previous === undefined) delete process.env.CODEXHOST_CLI_PATH;
    else process.env.CODEXHOST_CLI_PATH = previous;
    rmSync(root, { recursive: true, force: true });
  }
});

test("extract skips private whispers, strips response-annotations, and ignores NO_REPLY", () => {
  const messages = [
    {
      seq: 10,
      senderType: "agent",
      visibleToMemberIds: ["m1", "m2"],
      content: "规则：这是群内私聊悄悄话，绝不能被提取",
    },
    {
      seq: 11,
      senderType: "user",
      private: true,
      content: "决策：private 标记为 true 的悄悄话也绝不能被提取",
    },
    {
      seq: 12,
      senderType: "agent",
      content: "[[NO_REPLY]]",
    },
    {
      seq: 13,
      senderType: "agent",
      content:
        '<response-annotations>{"items":[{"quote":"规则：引用块里的内容不应被提取"}]}</response-annotations>\n[[NO_REPLY]]',
    },
    {
      seq: 14,
      senderType: "agent",
      content:
        '<response-annotations>{"items":[{"quote":"决策：注释引用不要提取"}]}</response-annotations>\n[Memory review] 忽略本条',
    },
    {
      seq: 15,
      senderType: "agent",
      visibleToMemberIds: [],
      content:
        '<response-annotations>{"items":[{"quote":"规则：仅引用"}]}</response-annotations>\n决策：统一使用 pnpm 安装依赖',
    },
  ];

  const found = extract(messages, []);
  assert.equal(found.length, 1);
  assert.deepEqual(found[0], {
    kind: "decision",
    text: "统一使用 pnpm 安装依赖",
    seq: 15,
  });
});

test("createGroups adapts leader sorting, offline remote members, private whispers, pendingWakes and desktop status", async () => {
  const originalFetch = globalThis.fetch;
  const rpcCalls = [];
  const backendCalls = [];

  globalThis.fetch = async (url, init) => {
    const body = JSON.parse(init.body);
    rpcCalls.push({ url, method: body.method, args: body.payload.args });
    if (body.method === "codexhost/groups/list") {
      return {
        ok: true,
        async json() {
          return {
            result: {
              ok: true,
              value: {
                rooms: [
                  {
                    roomId: `remote:${ROOM_ID}`,
                    title: "远端群",
                    members: [],
                  },
                  {
                    roomId: ROOM_ID,
                    title: "研发群",
                    lastSeq: 12,
                    leaderMemberId: "m-leader",
                    members: [
                      { memberId: "m-worker", displayName: "Worker", handle: "worker", status: "active" },
                      {
                        memberId: "m-offline",
                        displayName: "Remote Offline",
                        handle: "offline",
                        status: "active",
                        remote: { online: false },
                      },
                      {
                        memberId: "m-online-remote",
                        displayName: "Remote Online",
                        handle: "remote",
                        status: "active",
                        remote: { online: true },
                      },
                      { memberId: "m-leader", displayName: "Leader", handle: "leader", status: "active" },
                    ],
                  },
                ],
              },
            },
          };
        },
      };
    }
    if (body.method === "codexhost/groups/messages/read") {
      return {
        ok: true,
        async json() {
          return {
            result: {
              ok: true,
              value: {
                roomId: ROOM_ID,
                totalSeq: 20,
                messages: [
                  {
                    seq: 18,
                    roomId: ROOM_ID,
                    senderType: "agent",
                    visibleToMemberIds: ["m-leader"],
                    content: "规则：悄悄话不能发给后端",
                  },
                  {
                    seq: 19,
                    roomId: ROOM_ID,
                    senderType: "user",
                    private: true,
                    content: "决策：private 悄悄话不能发给后端",
                  },
                  {
                    seq: 20,
                    roomId: ROOM_ID,
                    senderType: "agent",
                    content: "决策：公开讨论结论",
                  },
                ],
              },
            },
          };
        },
      };
    }
    if (body.method === "codexhost/groups/message/post") {
      const target = body.payload.args.targetMemberIds[0];
      if (target === "m-leader") {
        return {
          ok: true,
          async json() {
            return {
              result: {
                ok: true,
                value: {
                  message: { roomId: ROOM_ID },
                  awakenedMemberIds: [],
                  room: { pendingWakes: [{ memberId: "m-leader" }] },
                },
              },
            };
          },
        };
      }
      if (target === "m-worker") {
        return {
          ok: true,
          async json() {
            return {
              result: {
                ok: true,
                value: {
                  message: { roomId: ROOM_ID },
                  awakenedMemberIds: ["m-worker"],
                  room: { pendingWakes: [] },
                },
              },
            };
          },
        };
      }
      return {
        ok: true,
        async json() {
          return {
            result: {
              ok: true,
              value: {
                message: { roomId: ROOM_ID },
                awakenedMemberIds: [],
                room: { pendingWakes: [] },
              },
            },
          };
        },
      };
    }
    throw new Error(`Unexpected RPC: ${body.method}`);
  };

  try {
    const controller = new AbortController();
    const invoke = async (method, params) => {
      backendCalls.push({ method, params });
      if (method === "review") return params.messages;
      throw new Error(`Unexpected invoke: ${method}`);
    };
    const groups = createGroups({ hostTarget: "web", signal: controller.signal }, invoke);

    const rooms = await groups.list();
    assert.equal(rooms.length, 1);
    assert.deepEqual(
      rooms[0].members.map((m) => [m.memberId, m.isLeader]),
      [
        ["m-leader", true],
        ["m-worker", false],
        ["m-online-remote", false],
      ],
    );

    const forwarded = await groups.review(rooms[0]);
    assert.equal(rooms[0].lastSeq, 20);
    assert.equal(forwarded.length, 1);
    assert.equal(forwarded[0].seq, 20);

    assert.equal(await groups.reflect(rooms[0], "m-leader", true), "sentQueued");
    assert.equal(await groups.reflect(rooms[0], "m-worker", false), "sent");
    await assert.rejects(() => groups.reflect(rooms[0], "m-online-remote", true), /notAwake/u);

    // Desktop preview accepts totalSeq fallback from CLI status
    const desktopGroups = createGroups(
      { hostTarget: "desktop", signal: controller.signal },
      async (method, params) => {
        if (method === "group" && params.action === "memory/read") {
          return { roomId: ROOM_ID, memoryVersion: 3, content: "" };
        }
        if (method === "group" && params.action === "status") {
          return { roomId: ROOM_ID, totalSeq: 88 };
        }
        if (method === "preview") {
          return { next: "ok", shown: 1, total: 1, bytes: 2, changed: true, secretCount: 0, limit: params.limit, lastSeq: params.lastSeq };
        }
        throw new Error(`Unexpected desktop invoke: ${method}`);
      },
    );
    const desktopRoom = { roomId: ROOM_ID, scope: `group:${ROOM_ID}`, lastSeq: 0 };
    const plan = await desktopGroups.preview(desktopRoom, 2, true, false);
    assert.equal(desktopRoom.lastSeq, 88);
    assert.equal(plan.limit, 4096);
  } finally {
    globalThis.fetch = originalFetch;
  }
});
