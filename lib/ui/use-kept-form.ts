"use client";

import { startTransition, type FormEvent } from "react";
import type { ZodType } from "zod";

import { useClientValidation } from "@/lib/ui/client-validation";

/**
 * A form that keeps what was typed (Y1, D-Y01, docs/04 section 11.15).
 *
 * A React 19 `<form action>` resets its fields after every submit, a refusal
 * included. This is the other way to submit: `onSubmit` reads the `FormData`,
 * checks it with `useClientValidation` (the same zod schema the Server Action
 * parses; the one client-side validator), and only when the form is valid
 * dispatches the action inside `startTransition` - which never resets the form,
 * so a server refusal leaves every field as typed. The server stays
 * authoritative.
 *
 * `error(name)` is the message key to show under a field: a client error first,
 * else the server's `fieldErrors` from the last submit.
 */
export function useKeptForm({
  schema,
  dispatch,
  serverFieldErrors,
}: {
  schema: ZodType;
  dispatch: (formData: FormData) => void;
  serverFieldErrors?: Record<string, string>;
}) {
  const { clientErrors, check } = useClientValidation(schema);

  const onSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const form = event.currentTarget;
    const formData = new FormData(form);
    if (!check(form, formData)) return;
    startTransition(() => dispatch(formData));
  };

  return {
    onSubmit,
    error: (name: string): string | undefined => clientErrors?.[name] ?? serverFieldErrors?.[name],
  };
}
