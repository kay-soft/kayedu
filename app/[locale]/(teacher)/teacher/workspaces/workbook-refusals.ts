import type { WorkbookActionState } from "@/lib/validation/workbooks";

/**
 * Z8 (D-Z08) — a workspace workbook writer's refusal, as the shared workbook
 * dialogs read it (`WorkbookActionState`: a field error where the refusal is
 * about one field, else a form error; i18n keys under `Workbooks.errors` /
 * `Codes.errors`). The same routing as the branch actions', minus the cut
 * and the method — a workspace form posts neither. A plain module (not
 * "use server"), shared by the teacher's and the assistant's actions.
 */

const CONFIG_FIELD: Record<string, string> = {
  classNotFound: "classGroupId",
  invalidPrice: "price",
  invalidQuantity: "initialCopies",
  // AA8 (D-AA8-1, D-AA8-4)
  invalidBuyerRule: "buyerRule",
  codeNoClass: "classGroupId",
};

export function configRefusal(error: string): WorkbookActionState {
  const field = CONFIG_FIELD[error];
  return field ? { fieldErrors: { [field]: error } } : { error };
}

export function stockRefusal(result: { error: string; onHand?: number }): WorkbookActionState {
  switch (result.error) {
    case "notEnoughStock":
      return { fieldErrors: { quantity: "notEnoughStock" }, errorValues: { onHand: result.onHand ?? 0 } };
    case "reasonRequired":
      return { fieldErrors: { note: "reasonRequired" } };
    case "invalidQuantity":
      return { fieldErrors: { quantity: "invalidQuantity" } };
    case "invalidPrice":
      return { fieldErrors: { price: "invalidPrice" } };
    default:
      return { error: result.error };
  }
}

export function saleRefusal(result: { error: string; onHand?: number }): WorkbookActionState {
  switch (result.error) {
    case "notEnoughStock":
      return { fieldErrors: { quantity: "notEnoughStock" }, errorValues: { onHand: result.onHand ?? 0 } };
    case "invalidQuantity":
      return { fieldErrors: { quantity: "invalidQuantity" } };
    case "studentNotFound":
      return { fieldErrors: { studentProfileId: "studentNotFound" } };
    default:
      return { error: result.error };
  }
}
