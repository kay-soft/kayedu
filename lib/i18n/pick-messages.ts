import type { AbstractIntlMessages } from "next-intl";

/** The groups named (`"Shared"`, `"Auth.errors"`), in their own places. A name with nothing behind it throws. */
export function pickMessages(messages: AbstractIntlMessages, names: readonly string[]): AbstractIntlMessages {
  let picked: AbstractIntlMessages = {};
  for (const name of names) {
    const path = name.split(".");
    let found: AbstractIntlMessages | string | undefined = messages;
    for (const part of path) found = typeof found === "object" ? found[part] : undefined;
    if (found === undefined) throw new Error(`No message group "${name}".`);
    picked = mergeMessages(picked, path.reduceRight<AbstractIntlMessages | string>((inner, part) => ({ [part]: inner }), found) as AbstractIntlMessages);
  }
  return picked;
}

/** Both trees in one; `more` wins where they meet. Neither is changed. */
export function mergeMessages(base: AbstractIntlMessages, more: AbstractIntlMessages): AbstractIntlMessages {
  const merged: AbstractIntlMessages = { ...base };
  for (const [key, value] of Object.entries(more)) {
    const own = merged[key];
    // A list (day names) is one text, never joined with another.
    const both = typeof own === "object" && typeof value === "object" && !Array.isArray(own) && !Array.isArray(value);
    merged[key] = both ? mergeMessages(own, value) : value;
  }
  return merged;
}
