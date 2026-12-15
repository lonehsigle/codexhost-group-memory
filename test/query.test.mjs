import assert from "node:assert/strict";
import { test } from "node:test";
import { matchesTerms, searchTerms } from "../query.mjs";

test("search normalizes width, case and equivalent Unicode without changing stored values", () => {
  const values = ["Ｄｅｍｏ", "Run ＰＮＰＭ", "cafe\u0301"];
  const original = [...values];
  assert.deepEqual(searchTerms("  ＤＥＭＯ\u3000pnpm  CAFÉ "), ["demo", "pnpm", "café"]);
  assert.equal(matchesTerms(values, searchTerms("demo pnpm café")), true);
  assert.equal(matchesTerms(values, searchTerms("demo npm absent")), false);
  assert.deepEqual(values, original);
});

test("empty filters match all values and terms can span distinct fields", () => {
  assert.deepEqual(searchTerms(" \t\n\u3000"), []);
  assert.equal(matchesTerms([], []), true);
  assert.equal(matchesTerms(["build.pnpm", "review-3", "Use lockfile"], searchTerms("LOCKFILE review-3")), true);
  assert.equal(matchesTerms(["abc"], searchTerms("a b")), true);
  assert.equal(matchesTerms(["abc"], searchTerms("a d")), false);
});
