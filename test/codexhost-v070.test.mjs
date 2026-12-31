import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

import { createGroups } from "../groups.mjs";
import { translate } from "../locale.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, "..");

test("manifest.json v1.7.0 fits CodexHost v0.70.0 summary budget", async () => {
  const manifest = JSON.parse(await readFile(path.join(rootDir, "manifest.json"), "utf8"));
  assert.equal(manifest.version, "1.7.0");
  assert.equal("permissions" in manifest, false);
  assert.ok(manifest.description["zh-CN"].length <= 160);
});

test("groups.list parses CodexHost v0.70.0 member replyFailure and ranks healthy reflection candidates first", async () => {
  const roomIdNormal = "11111111-1111-4111-8111-111111111111";
  const roomIdLightweight = "22222222-2222-4222-8222-222222222222";
  const api = {
    hostTarget: "desktop",
    signal: new AbortController().signal,
  };
  const invoke = async (_method, args) => {
    if (args.action === "list") {
      return {
        rooms: [
          {
            roomId: roomIdNormal,
            title: "Normal Room",
            leaderMemberId: "m-leader-fail",
            lightweightMode: false,
            lastSeq: 8,
            members: [
              {
                memberId: "m-leader-fail",
                handle: "lead",
                displayName: "Leader",
                status: "active",
                replyFailure: { count: 2, triggerSeq: 7 },
              },
              {
                memberId: "m-healthy",
                handle: "dev",
                displayName: "Dev",
                status: "active",
              },
            ],
          },
          {
            roomId: roomIdLightweight,
            title: "Lightweight Room",
            leaderMemberId: "m-lw-leader",
            lightweightMode: true,
            lastSeq: 12,
            members: [
              {
                memberId: "m-lw-fail",
                handle: "qa",
                displayName: "QA",
                status: "active",
                replyFailure: { count: 4, triggerSeq: 11 },
              },
              {
                memberId: "m-lw-ok",
                handle: "fe",
                displayName: "FE",
                status: "active",
              },
              {
                memberId: "m-lw-leader",
                handle: "lead",
                displayName: "LW Leader",
                status: "active",
                replyFailure: { count: 1, triggerSeq: 12 },
              },
            ],
          },
        ],
      };
    }
    throw new Error(`unexpected action: ${args.action}`);
  };

  const groups = createGroups(api, invoke);
  const rooms = await groups.list();
  assert.equal(rooms.length, 2);

  // In non-lightweight room, healthy seat is ranked ahead of failing leader
  const normal = rooms.find((r) => r.roomId === roomIdNormal);
  assert.deepEqual(
    normal.members.map((m) => m.memberId),
    ["m-healthy", "m-leader-fail"],
  );
  assert.equal(normal.members[1].replyFailureCount, 2);
  assert.equal(normal.members[1].replyFailureTriggerSeq, 7);

  // In lightweight room, leader stays first (only full-transcript witness), healthy non-leader ahead of failing non-leader
  const lw = rooms.find((r) => r.roomId === roomIdLightweight);
  assert.deepEqual(
    lw.members.map((m) => m.memberId),
    ["m-lw-leader", "m-lw-ok", "m-lw-fail"],
  );
  assert.equal(lw.members[0].replyFailureCount, 1);
  assert.equal(lw.members[2].replyFailureCount, 4);
  assert.equal(translate(true, "replyFailureTag"), "回复失败");
  assert.equal(translate(false, "replyFailureTag"), "Reply failures");
});
