import { z } from "zod";
import { WAITLIST_FIELDS } from "../src/content/access";

const NOTE_MAX = 1000;

const EntrySchema = z.object({
  email: z.string().trim().toLowerCase().pipe(z.email().max(254)),
  note: z
    .string()
    .trim()
    .max(NOTE_MAX)
    .transform((note) => note || undefined),
});

export type WaitlistEntry = z.infer<typeof EntrySchema>;

export type WaitlistSubmission =
  | { readonly _tag: "Entry"; readonly entry: WaitlistEntry }
  | { readonly _tag: "Invalid" }
  | { readonly _tag: "Bot" };

const textField = (form: FormData, name: string): string => {
  const value = form.get(name);
  return typeof value === "string" ? value : "";
};

/** Bots that fill the honeypot are told they succeeded and stored nowhere. */
export const parseWaitlistForm = (form: FormData): WaitlistSubmission => {
  if (textField(form, WAITLIST_FIELDS.trap)) return { _tag: "Bot" };
  const parsed = EntrySchema.safeParse({
    email: textField(form, WAITLIST_FIELDS.email),
    note: textField(form, WAITLIST_FIELDS.note),
  });
  return parsed.success
    ? { _tag: "Entry", entry: parsed.data }
    : { _tag: "Invalid" };
};
