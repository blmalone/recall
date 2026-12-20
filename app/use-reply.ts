import { useRef, useState, useEffect } from "react";
import type { Action } from "../lib/model";
import type { Run } from "./client";

export function useReply(run: Run) {
  const controller = useRef<AbortController | null>(null);
  const [preview, setPreview] = useState<string>();
  useEffect(() => () => controller.current?.abort(), []);
  async function send(action: Extract<Action, { op: "askTutor" | "plan" }>) {
    if (controller.current) return;
    const active = new AbortController();
    controller.current = active;
    setPreview("");
    try {
      return await run(action, { signal: active.signal, show: setPreview });
    } finally {
      controller.current = null;
      setPreview(undefined);
    }
  }
  return { send, preview, stop: () => controller.current?.abort() };
}
