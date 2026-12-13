import { lineList } from "@/lib/workbook-codes";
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
  buyerRuleNeedsClass: "buyerRule",
};

export function configRefusal(error: string): WorkbookActionState {
  const field = CONFIG_FIELD[error];
  return field ? { fieldErrors: { [field]: error } } : { error };
}

export function stockRefusal(result: { error: string; onHand?: number; lines?: number[] }): WorkbookActionState {
  switch (result.error) {
    case "notEnoughStock":
      return { fieldErrors: { quantity: "notEnoughStock" }, errorValues: { onHand: result.onHand ?? 0 } };
    case "reasonRequired":
      return { fieldErrors: { note: "reasonRequired" } };
    case "invalidQuantity":
      return { fieldErrors: { quantity: "invalidQuantity" } };
    case "invalidPrice":
      return { fieldErrors: { price: "invalidPrice" } };
    case "existingCodes": {
      const { list, more } = lineList(result.lines ?? []);
      return { fieldErrors: { codes: "existingCodes" }, errorValues: { lines: list, more } };
    }
    case "invalidCode":
    case "tooManyCodes":
    case "codesRequired":
      return { fieldErrors: { codes: result.error } };
    default:
      return { error: result.error };
  }
}

/** The line numbers of a refused batch (the first ten of each, and how many more). */
export function codeLineValues(batch: { blank: number[]; duplicate: number[]; tooLong: number[] }): Record<string, string | number> {
  const blank = lineList(batch.blank);
  const duplicate = lineList(batch.duplicate);
  const tooLong = lineList(batch.tooLong);
  return {
    blank: blank.list,
    blankMore: blank.more,
    duplicate: duplicate.list,
    duplicateMore: duplicate.more,
    tooLong: tooLong.list,
    tooLongMore: tooLong.more,
  };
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
