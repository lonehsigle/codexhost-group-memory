import assert from "node:assert/strict";
import { test } from "node:test";
import { extract } from "../engine.mjs";
import { createGroups } from "../groups.mjs";
import { translate } from "../locale.mjs";

const ROOM_ID = "aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee";
const LEADER_ID = "11111111-1111-4111-8111-111111111111";
const WORKER_ID = "22222222-2222-4222-8222-222222222222";

test("groups.list preserves lightweightMode, lightweightActive, and routedOnly member flags", async (context) => {
  const originalFetch = globalThis.fetch;
  context.after(() => {
    globalThis.fetch = originalFetch;
  });

  globalThis.fetch = async (url) => {
    assert.equal(url, "api/codexhost/groups/list");
    return {
      ok: true,
      async json() {
        return {
          result: {
            ok: true,
            value: {
              rooms: [
                {
                  roomId: ROOM_ID,
                  title: "轻量研发群",
                  leaderMemberId: LEADER_ID,
                  lightweightMode: true,
                  lastSeq: 12,
                  members: [
                    { memberId: WORKER_ID, handle: "worker", displayName: "Worker", status: "active" },
                    { memberId: LEADER_ID, handle: "leader", displayName: "Leader", status: "active" },
                  ],
                },
                {
                  roomId: "bbbbbbbb-bbbb-4ccc-8ddd-eeeeeeeeeeee",
                  title: "无领队轻量标志",
                  lightweightMode: true,
                  lastSeq: 3,
                  members: [
                    { memberId: WORKER_ID, handle: "worker", displayName: "Worker", status: "active" },
                  ],
                },
              ],
            },
          },
        };
      },
    };
  };

  const groups = createGroups(
    { hostTarget: "web", signal: new AbortController().signal },
    async () => {
      throw new Error("unexpected invoke");
    },
  );
  const rooms = await groups.list();
  assert.equal(rooms.length, 2);
  assert.equal(rooms[0].lightweightMode, true);
  assert.equal(rooms[0].lightweightActive, true);
  assert.equal(rooms[0].members[0].memberId, LEADER_ID);
  assert.equal(rooms[0].members[0].isLeader, true);
  assert.equal(rooms[0].members[0].routedOnly, false);
  assert.equal(rooms[0].members[1].memberId, WORKER_ID);
  assert.equal(rooms[0].members[1].routedOnly, true);

  assert.equal(rooms[1].lightweightMode, true);
  assert.equal(rooms[1].lightweightActive, false);
  assert.equal(rooms[1].members[0].routedOnly, false);
});

test("extract skips v0.65+ systemNotice and scheduled user triggers while keeping agent findings and routed public messages", () => {
  const found = extract(
    [
      {
        seq: 1,
        roomId: ROOM_ID,
        senderType: "user",
        content: "规则：这是定时任务模板，不应提炼",
        schedule: { id: "sched-1", name: "Daily Check", runId: "run-1", runNumber: 4 },
      },
      {
        seq: 2,
        roomId: ROOM_ID,
        senderType: "agent",
        content: "经验：定时巡检发现慢查询需加联合索引",
        schedule: { id: "sched-1", name: "Daily Check", runId: "run-1", runNumber: 4 },
        recipientMemberIds: [LEADER_ID],
      },
      {
        seq: 3,
        roomId: ROOM_ID,
        senderType: "agent",
        content: "规则：不应从系统通知提取",
        systemNotice: { kind: "member_reply_failed", memberName: "Worker" },
      },
      {
        seq: 4,
        roomId: ROOM_ID,
        senderType: "agent",
        content: "",
        uiCardId: "card-9",
      },
      {
        seq: 5,
        roomId: ROOM_ID,
        senderType: "agent",
        content: "决策：轻量协作模式下由领队统一汇总交付",
        recipientMemberIds: [LEADER_ID],
      },
    ],
    [],
  );

  assert.deepEqual(
    found.map((item) => ({ seq: item.seq, kind: item.kind, text: item.text })),
    [
      { seq: 5, kind: "decision", text: "轻量协作模式下由领队统一汇总交付" },
      { seq: 2, kind: "pattern", text: "定时巡检发现慢查询需加联合索引" },
    ],
  );
});

test("groups.review filters structured systemNotice messages before backend extraction", async (context) => {
  const originalFetch = globalThis.fetch;
  context.after(() => {
    globalThis.fetch = originalFetch;
  });

  globalThis.fetch = async (url) => {
    assert.equal(url, "api/codexhost/groups/messages/read");
    return {
      ok: true,
      async json() {
        return {
          result: {
            ok: true,
            value: {
              roomId: ROOM_ID,
              totalSeq: 6,
              messages: [
                {
                  seq: 5,
                  roomId: ROOM_ID,
                  senderType: "agent",
                  content: "错误：系统故障",
                  systemNotice: { kind: "relay_limit", limit: 10 },
                },
                {
                  seq: 6,
                  roomId: ROOM_ID,
                  senderType: "agent",
                  content: "决策：正式发布 v1.6.0",
                  recipientMemberIds: [LEADER_ID],
                },
              ],
            },
          },
        };
      },
    };
  };

  let forwarded = null;
  const groups = createGroups(
    { hostTarget: "web", signal: new AbortController().signal },
    async (method, params) => {
      assert.equal(method, "review");
      forwarded = params;
      return [];
    },
  );
  await groups.review({ roomId: ROOM_ID, scope: `group:${ROOM_ID}`, lastSeq: 0 });
  assert.equal(forwarded.messages.length, 1);
  assert.equal(forwarded.messages[0].seq, 6);
  assert.deepEqual(forwarded.messages[0].recipientMemberIds, [LEADER_ID]);
  assert.ok(translate(true, "lightweightReflectHint").includes("轻量协作模式"));
  assert.ok(translate(false, "lightweightReflectHint").includes("Lightweight mode"));
});
