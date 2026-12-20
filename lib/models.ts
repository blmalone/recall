import { z } from "zod";

// Stored choices keep the original model IDs and astra-high compatible with older plans.
export const models = [
  {
    id: "gpt-6.3-astra",
    name: "6.3 Astra",
    description: "Complex questions",
    steps: [
      ["astra-low", "low"],
      ["gpt-6.3-astra", "medium"],
      ["astra-high", "high"],
      ["astra-xhigh", "xhigh"],
      ["astra-max", "max"],
    ],
  },
  {
    id: "gpt-6.2-sol",
    name: "6.2 Sol",
    description: "Everyday learning",
    steps: [
      ["gpt-6.2-sol", "low"],
      ["sol-medium", "medium"],
      ["sol-high", "high"],
      ["sol-xhigh", "xhigh"],
      ["sol-max", "max"],
    ],
  },
  {
    id: "gpt-5.4-mini",
    name: "5.4 Mini",
    description: "Quick, low-cost replies",
    steps: [
      ["gpt-5.4-mini", undefined],
      ["mini-low", "low"],
      ["mini-medium", "medium"],
      ["mini-high", "high"],
      ["mini-xhigh", "xhigh"],
    ],
  },
] as const;
export const modelChoice = z.enum([
  "default",
  "auto",
  ...models.flatMap((m) => m.steps.map(([choice]) => choice)),
] as const);
export type ModelChoice = z.infer<typeof modelChoice>;
export const defaultModel = "astra-high";
export function serverModel() {
  return process.env.OPENAI_MODEL || defaultModel;
}

export function modelDetails(choice: string) {
  const model = models.find((m) => m.steps.some(([key]) => key === choice));
  if (!model) return;
  const index = model.steps.findIndex(([key]) => key === choice);
  return { ...model, index, effort: model.steps[index][1] };
}

// No extra provider call to classify a question. Only explicit Auto can upgrade.
export function selectModel(choice: ModelChoice = "default", prompt = "") {
  if (choice === "auto") {
    choice =
      prompt.length > 700 ||
      /\b(prove|proof|derive|critique|trade-?offs?|in depth|go deeper|rigorously|counterexample|step by step)\b/i.test(
        prompt,
      )
        ? "gpt-6.3-astra"
        : "gpt-5.4-mini";
  }
  const selected = choice === "default" ? serverModel() : choice;
  const details = modelDetails(selected);
  return { model: details?.id ?? selected, effort: details?.effort };
}
