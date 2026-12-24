import { z } from "zod";
import type { Fact } from "./brief-facts";

export const model = "gpt-6.3-astra";
export const maxOutput = 2048;

const instructions = `Write a personal daily brief for one adult opening their private tracking app. Only use the numbered observations supplied. Look for a useful connection across measurements, or a meaningful contrast with this person's usual pattern. If evidence is sparse or mixed, be precise about that. A quiet day deserves a quiet summary. Avoid a list of stats and generic praise.

Return a short, sentence-case headline (at most 8 words), one plain-English insight (at most 32 words) and one short, concrete thing to notice or log next (at most 18 words). Use second person. No jargon, markup, labels, emojis or hype. The app shows the actual figures underneath. Prefer words, never invent or calculate numbers. Cite the indexes of 1 to 3 supporting observations, most relevant first.

A log is not proof of activity or inactivity. Counts of habits logged do not indicate success. Higher reaction times mean slower responses. Scores and associations are descriptive, never causal. Practice, timing, and gaps can influence comparisons. Never diagnose, infer illness, predict health, recommend treatments, prescribe exercise, or advise on medication, diet or supplements. Don't mention sleep, readiness, heart data, Oura or any signals not supplied. Never assume two records occurred in a particular order unless the timing is explicit. A weekly comparison uses completed days and excludes today.`;

const line = (length: number) =>
  z
    .string()
    .trim()
    .min(1)
    .max(length)
    .refine(
      (s) =>
        !/[\r\n<>*#]|https?:|\b(?:diagnos\w*|medication\w*|disease|illness|infection|oura|hrv|sick|sleep|readiness|antidepressant\w*|prescri\w*|dosage|caused|causes|causing)\b/i.test(
          s,
        ),
    );
const result = z.strictObject({
  headline: line(90),
  insight: line(300),
  watch: line(160),
  evidence: z.array(z.int().nonnegative()).min(1).max(3),
});
const responseSchema = z.object({
  status: z.literal("completed"),
  model: z
    .string()
    .refine(
      (s) =>
        s === model ||
        (s.startsWith(model) &&
          /^-\d{4}-\d\d-\d\d$/.test(s.slice(model.length))),
    ),
  output: z.array(
    z.object({
      type: z.string(),
      content: z
        .array(z.object({ type: z.string(), text: z.string().optional() }))
        .optional(),
    }),
  ),
});

export async function interpret(facts: Fact[]) {
  const key = process.env.OPENAI_API_KEY?.trim();
  if (!key || !facts.length || facts.length > 20)
    throw new Error("Brief unavailable");
  // Copy only fixed labels and computed summaries. No free text, raw points,
  // account identifiers, imported labels or journal contents are sent.
  const input = JSON.stringify(
    facts.map(({ label, detail }, index) => ({ index, label, detail })),
  );
  if (input.length > 3600) throw new Error("Brief input too long");
  const response = await fetch("https://api.openai.com/v1/responses", {
    method: "POST",
    headers: {
      Authorization: "Bearer " + key,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      model,
      store: false,
      reasoning: { effort: "high" },
      max_output_tokens: maxOutput,
      instructions,
      input,
      text: {
        format: {
          type: "json_schema",
          name: "daily_brief",
          strict: true,
          schema: {
            type: "object",
            additionalProperties: false,
            required: ["headline", "insight", "watch", "evidence"],
            properties: {
              headline: { type: "string" },
              insight: { type: "string" },
              watch: { type: "string" },
              evidence: { type: "array", items: { type: "integer" } },
            },
          },
        },
      },
    }),
    cache: "no-store",
    redirect: "error",
    signal: AbortSignal.timeout(90000),
  });
  if (!response.ok) throw new Error("Brief service unavailable");
  const output = responseSchema.parse(await response.json()).output;
  const parts = output
    .filter((item) => item.type === "message")
    .flatMap((item) => item.content ?? []);
  if (parts.length !== 1 || parts[0].type !== "output_text" || !parts[0].text)
    throw new Error("Brief incomplete");
  const { evidence, ...text } = result.parse(JSON.parse(parts[0].text));
  const cited = [...new Set(evidence)].map((i) => facts[i]);
  if (!cited.every(Boolean)) throw new Error("Unknown evidence");
  const allNumbers = (s: string) => s.match(/\d+(?:\.\d+)?/g) ?? [];
  const measured = new Set(cited.flatMap((f) => allNumbers(f.detail)));
  if (allNumbers(Object.values(text).join(" ")).some((n) => !measured.has(n)))
    throw new Error("Unsupported value");
  return { ...text, evidence: cited };
}
