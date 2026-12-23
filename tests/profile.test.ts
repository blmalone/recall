import test from "node:test";
import assert from "node:assert/strict";
import { fields, measurements, profileText } from "../lib/profile";
import type { Settings } from "../lib/types";

test("profile preserves fractional inches, unit changes and explicit removals", () => {
  const initial: Settings = { zone: "UTC", weight: "lb" };
  const inputs = {
    ...fields(initial),
    feet: "5",
    inches: "7.25",
    mass: "143.5",
  };
  const result = { ...initial, ...measurements(inputs, "lb", initial) };
  assert.equal(profileText(result), "5′7.25″ · 143.5 lb");
  assert.equal(result.heightCm, 67.25 * 2.54);
  const metric = measurements(fields(result, "kg"), "kg", result);
  assert.equal(metric.heightCm, result.heightCm);
  assert.equal(metric.weightKg, result.weightKg);
  assert.deepEqual(measurements(fields(initial), "lb", result), {
    weightKg: undefined,
    heightCm: undefined,
  });
});
