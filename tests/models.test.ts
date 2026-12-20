import test from "node:test";
import assert from "node:assert/strict";
import { modelChoice, selectModel } from "../lib/models";

test("automatic selection is opt-in and explicit choices take priority", () => {
  assert.equal(selectModel("auto", "What is a limit?").model, "gpt-5.4-mini");
  assert.equal(selectModel("auto", "Derive the result").model, "gpt-6.3-astra");
  assert.equal(selectModel("auto", "x".repeat(701)).effort, "medium");
  assert.equal(
    selectModel("gpt-5.4-mini", "Derive the result").model,
    "gpt-5.4-mini",
  );
  assert.deepEqual(selectModel("astra-high"), {
    model: "gpt-6.3-astra",
    effort: "high",
  });
  assert.equal(modelChoice.safeParse("arbitrary-model").success, false);
});
