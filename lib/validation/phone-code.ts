import { z } from "zod";

// Relative imports on purpose (matches lib/validation/auth.ts): the gates parse
// with the real schemas outside the Next.js runtime.
import { toAsciiDigits } from "../digits.ts";
import { PHONE_CODE } from "../phone-code/rules.ts";
import type { CodeWait } from "../phone-code/wait.ts";
import { localeSchema, password, phoneOrEmail } from "./auth.ts";
import { requiredPhone } from "./phone-schema.ts";

/**
 * Confirming a phone and resetting a password (GO2, D-GO2). Message keys
 * resolve under `Auth.errors`. A code may be typed with Arabic digits or spaces.
 */
export const phoneCodeField = z
  .string()
  .max(40, "codeFormat")
  .transform((value) => toAsciiDigits(value).replace(/\s/g, ""))
  .refine((value) => new RegExp(`^\\d{${PHONE_CODE.digits}}$`).test(value), "codeFormat");

const next = z.string().max(512).optional();

export const sendPhoneCodeSchema = z.object({ locale: localeSchema });
export const confirmPhoneSchema = z.object({ code: phoneCodeField, locale: localeSchema, next });

/** "Send code": `onScreen` is test mode's alone (lib/phone-code/screen.ts); `wait` — until the next one, sent or refused. */
export type SendPhoneCodeState = { error?: string; status?: "sent"; onScreen?: string; wait?: CodeWait };
export const IDLE_SEND_CODE_STATE: SendPhoneCodeState = {};

export type ConfirmPhoneState = { error?: string; fieldErrors?: Record<string, string>; status?: "confirmed"; href?: string };
export const IDLE_CONFIRM_PHONE_STATE: ConfirmPhoneState = {};

/** "Forgot password?": one field, a phone or an email — which one decides the way. */
export const requestResetSchema = z.object({ contact: phoneOrEmail, locale: localeSchema });

export type RequestResetState = {
  error?: string;
  fieldErrors?: Record<string, string>;
  /** The same answer whether or not an account exists. */
  status?: "emailAsked" | "codeAsked";
  /** The phone as typed (normalized), for the next step — or, when refused, for a code that came before. */
  phone?: string;
  onScreen?: string;
  /** By phone: until the next one may be asked, the same with and without an account. */
  wait?: CodeWait;
};
export const IDLE_REQUEST_RESET_STATE: RequestResetState = {};

const newPassword = {
  password,
  confirmPassword: z.string().max(72, "tooLong"),
  locale: localeSchema,
};
const same = (value: { password: string; confirmPassword: string }) => value.password === value.confirmPassword;
const mismatch = { path: ["confirmPassword"], message: "passwordMismatch" };

export const codeResetSchema = z.object({ phone: requiredPhone, code: phoneCodeField, ...newPassword }).refine(same, mismatch);
export const linkResetSchema = z.object(newPassword).refine(same, mismatch);

export type NewPasswordState = { error?: string; fieldErrors?: Record<string, string>; status?: "emailToo" };
export const IDLE_NEW_PASSWORD_STATE: NewPasswordState = {};
