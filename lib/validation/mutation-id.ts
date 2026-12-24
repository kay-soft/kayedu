import { z } from "zod";

/**
 * The number a form carries (docs/10 §5.2, §5.7): a UUID the browser makes
 * when the form opens (`MutationIdField`), posted with it. The server records
 * it with the write, so the same form sent again gets the earlier result.
 */
export const MUTATION_ID_FIELD = "mutationId";

/**
 * Lower case, as the database keeps it. Anything else reads as **no number**,
 * and the action refuses the sale (`formOutdated`): a sale is never recorded
 * unprotected.
 */
export const mutationIdField = z
  .unknown()
  .optional()
  .transform((value) => {
    const parsed = z.uuid().safeParse(typeof value === "string" ? value.trim().toLowerCase() : value);
    return parsed.success ? parsed.data : null;
  });

export function mutationIdFrom(formData: FormData): string | null {
  return mutationIdField.parse(formData.get(MUTATION_ID_FIELD));
}
