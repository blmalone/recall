import { useState } from "react";
import type { Action } from "../lib/model";
import type { Run } from "./client";

type Score = Extract<Action, { op: "recordQuiz" }>;

// Feedback is immediate. Keep a failed save retryable without another AI call.
export function useScore(run: Run) {
  const [pending, setPending] = useState<Score>();
  const [saving, setSaving] = useState(false);
  async function save(action: Score) {
    setSaving(true);
    setPending(action);
    if (await run(action)) setPending(undefined);
    setSaving(false);
  }
  return {
    saving,
    failed: !!pending && !saving,
    retry: () => pending && save(pending),
    record: (score: Omit<Score, "id" | "op">) =>
      save({ ...score, op: "recordQuiz", id: crypto.randomUUID() }),
  };
}
