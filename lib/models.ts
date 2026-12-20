import { z } from "zod";

export const modelChoice = z.enum([
  "default",
  "auto",
  "gpt-5.4-mini",
  "gpt-6.2-sol",
  "gpt-6.3-astra",
  "astra-high",
]);
export type ModelChoice = z.infer<typeof modelChoice>;
export const labels: Record<ModelChoice, string> = {
  default: "Server default",
  auto: "Automatic",
  "gpt-5.4-mini": "GPT-5.4 Mini",
  "gpt-6.2-sol": "GPT-6.2 Sol",
  "gpt-6.3-astra": "GPT-6.3 Astra",
  "astra-high": "Astra · High",
};

// No extra provider call to classify a question. Only explicit Auto can upgrade.
export function selectModel(choice: ModelChoice = "default", prompt = "") {
  const selected =
    choice === "auto"
      ? prompt.length > 700 ||
        /\b(prove|proof|derive|critique|trade-?offs?|in depth|go deeper|rigorously|counterexample|step by step)\b/i.test(
          prompt,
        )
        ? "gpt-6.3-astra"
        : "gpt-5.4-mini"
      : choice;
  const model =
    selected === "default"
      ? process.env.OPENAI_MODEL || "gpt-5.4-mini"
      : selected === "astra-high"
        ? "gpt-6.3-astra"
        : selected;
  const effort: "high" | "medium" | "low" | undefined =
    selected === "astra-high"
      ? "high"
      : model === "gpt-6.3-astra"
        ? "medium"
        : model === "gpt-6.2-sol"
          ? "low"
          : undefined;
  return { model, effort } as const;
}
