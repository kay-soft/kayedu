import { z } from "zod";

import { isDayKey } from "../branch-hours.ts";
import { dayMarker } from "../scheduling.ts";

/** A calendar day, or nothing (an empty box) = no edge. */
const day = z
  .string()
  .refine((value) => value === "" || isDayKey(value), "badDate")
  .nullish()
  .transform((value) => (value ? dayMarker(value) : null));

/** GO4 (OD-4) — what an Owner sends to take a copy of the branch's data. */
export const centerExportSchema = z
  .object({
    password: z.string().min(1).max(1024),
    locale: z.enum(["ar", "en"]).catch("ar"),
    from: day,
    to: day,
  })
  .refine((value) => !value.from || !value.to || value.from <= value.to, { path: ["to"], message: "badRange" });

/** Every refusal the export route can answer with — a key under `DataExport.errors`. */
export const EXPORT_ERRORS = [
  "signInRequired",
  "pickBranch",
  "supportNoExport",
  "forbidden",
  "badInput",
  "wrongPassword",
  "tooManyTries",
  "tooManyExports",
  "failed",
] as const;
