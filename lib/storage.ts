import { z } from "zod";
import { validDay } from "./calendar";
import { signalKeys } from "./signals";

const day = z
  .string()
  .refine((d) => validDay(d) && d >= "2013-01-01" && d <= "2100-12-31");
const readings = z
  .partialRecord(z.enum(signalKeys), z.number().finite().min(-1e9).max(1e9))
  .refine((d) => Object.keys(d).length > 0);
// Reject arbitrary fields, free text and individual sample traces. An
// explicitly uploaded personal file is separate from provider API access.
export const archiveSchema = z
  .record(day, readings)
  .refine((r) => Object.keys(r).length > 0 && Object.keys(r).length < 16000);
export const apiStorageApproved = () =>
  process.env.OURA_API_STORAGE_APPROVED === "true";
