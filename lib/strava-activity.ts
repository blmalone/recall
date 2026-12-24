import { z } from "zod";

// Shared by the file preview and the server boundary. No route, title,
// social metadata, gear, notes or other free-form activity fields.
export const activitySummary = z.strictObject({
  id: z.string().regex(/^[1-9]\d{0,18}$/),
  start: z.iso.datetime(),
  sport: z
    .string()
    .trim()
    .min(1)
    .max(48)
    .regex(/^[a-zA-Z][a-zA-Z 0-9_-]*$/),
  elapsed: z.number().nonnegative().max(31536000),
  moving: z.number().nonnegative().max(31536000).optional(),
  meters: z.number().nonnegative().max(1e8).optional(),
  climb: z.number().nonnegative().max(1e6).optional(),
  bpm: z.number().positive().max(350).optional(),
});
export type StravaActivity = z.infer<typeof activitySummary>;
export const stravaFile = z
  .array(activitySummary)
  .min(1)
  .max(15000)
  .refine((rows) => new Set(rows.map((r) => r.id)).size === rows.length);
export const pageSize = 5;
export type ActivityPage = {
  items: StravaActivity[];
  more: boolean;
  checked: string;
};
