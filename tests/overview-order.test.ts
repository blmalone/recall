import test from "node:test";
import assert from "node:assert/strict";
import {
  moveSection,
  overviewOrder,
  overviewSections,
} from "../lib/overview-order";

test("everyone gets one check-in and a saved order overrides either default", () => {
  const owner = overviewOrder();
  const member = overviewOrder(true);
  assert.deepEqual(owner.slice(0, 2), ["brief", "scores"]);
  assert.deepEqual(member.slice(0, 2), ["brief", "mood"]);
  assert.deepEqual(new Set(member), new Set(overviewSections));
  assert.deepEqual(overviewOrder(true, owner), owner);
  assert.deepEqual(overviewOrder(false, member), member);
});

test("partial and older layouts include each supported section exactly once", () => {
  const order = overviewOrder(false, ["focus", "training", "mood", "training"]);
  assert.deepEqual(order.slice(0, 4), ["brief", "training", "mood", "scores"]);
  assert.equal(order.length, overviewSections.length);
  assert.deepEqual(new Set(order), new Set(overviewSections));
});

test("reordering works in either direction without changing hidden rows or the input", () => {
  const original = overviewOrder();
  const visible = ["scores", "training", "mood"] as const;
  const moved = moveSection(original, "mood", "scores", visible);
  assert.deepEqual(moved, [
    "brief",
    "mood",
    "pulse",
    "scores",
    "metrics",
    "training",
    "activities",
    "trend",
  ]);
  assert.deepEqual(moveSection(moved, "mood", "training", visible), original);
  assert.deepEqual(original, overviewSections);
  assert.equal(moveSection(original, "scores", "scores"), original);
  assert.equal(moveSection(original, "pulse", "scores", visible), original);
});
