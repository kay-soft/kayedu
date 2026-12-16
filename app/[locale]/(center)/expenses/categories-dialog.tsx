"use client";

import { Tags } from "lucide-react";
import { useTranslations } from "next-intl";

import { EntityManager, type EntityAction, type EntityRecord } from "@/components/settings/entity-manager";
import type { EntityField } from "@/components/settings/entity-fields";
import { DialogLauncher, DialogShell } from "@/components/shared/dialog-shell";
import { Button } from "@/components/ui/button";

/**
 * Expenses -> Categories (Y1, D-Y01): the category manager is not part of the
 * page body any more. A "Categories" button in the page header opens this
 * dialog: the add form, then the list with Rename and Deactivate on every row
 * and Delete only for a category no expense uses (the page marks those with
 * `deletable`; the server action still refuses an in-use delete). Deactivating
 * or deleting never touches a recorded expense - it keeps its category label.
 * A fresh instance on every open (`DialogLauncher`, docs/04 section 11.15).
 */
export function ExpenseCategoriesDialog({
  fields,
  records,
  createAction,
  updateAction,
  toggleAction,
  deleteAction,
}: {
  fields: EntityField[];
  records: EntityRecord[];
  createAction: EntityAction;
  updateAction: EntityAction;
  toggleAction: EntityAction;
  deleteAction: EntityAction;
}) {
  const t = useTranslations("Expenses.categories");

  return (
    <DialogLauncher
      draft="expense-categories"
      button={(openDialog) => (
        <Button type="button" variant="outline" className="h-11 w-full px-4 sm:w-auto" onClick={openDialog}>
          <Tags className="size-4" aria-hidden />
          {t("button")}
        </Button>
      )}
      render={(dialog) => (
        <DialogShell
          {...dialog}
          title={t("title")}
          description={t("description")}
          cancelLabel={t("close")}
        >
          <EntityManager
            bare
            fields={fields}
            records={records}
            createAction={createAction}
            updateAction={updateAction}
            toggleAction={toggleAction}
            deleteAction={deleteAction}
            labels={{
              addTitle: t("addTitle"),
              addDescription: t("addDescription"),
              listTitle: t("listTitle"),
              listDescription: t("listDescription"),
              empty: t("empty"),
              edit: t("rename"),
            }}
          />
        </DialogShell>
      )}
    />
  );
}
