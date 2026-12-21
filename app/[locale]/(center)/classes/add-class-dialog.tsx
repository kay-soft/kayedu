"use client";

import { Plus } from "lucide-react";
import { useTranslations } from "next-intl";

import {
  NewClassDialogContent,
  type ClassFormDefaults,
} from "@/app/[locale]/(center)/classes/class-form";
import type { TermOption } from "@/components/center/class-period-fields";
import type { RoomOption } from "@/components/center/room-set-picker";
import type { TeacherOption } from "@/components/center/teacher-picker";
import { DialogLauncher } from "@/components/shared/dialog-shell";
import { Button } from "@/components/ui/button";
import type { SystemDefaults } from "@/lib/catalog";
import type { CatalogPickerData } from "@/lib/catalog-picker";
import type { RoomLinkPair } from "@/lib/rooms";

/**
 * The list-first pattern (docs/04 §5 "Dialog"), same as students/teachers.
 * AA5 (T4): on a teacher's own page `lockedTeacher` is that teacher — the same
 * dialog, with them already chosen and not changeable.
 */
export function AddClassDialog({
  teachers,
  catalog,
  systemDefaults,
  rooms,
  roomLinks,
  terms,
  noneLabel,
  defaults,
  lockedTeacher,
}: {
  teachers: TeacherOption[];
  /** The centre's offered systems → grades → subjects (U3). */
  catalog: CatalogPickerData;
  systemDefaults: Record<string, SystemDefaults>;
  rooms: RoomOption[];
  roomLinks: RoomLinkPair[];
  terms: TermOption[];
  noneLabel: string;
  defaults: ClassFormDefaults;
  lockedTeacher?: { userId: string; name: string };
}) {
  const t = useTranslations("Classes");

  return (
    <DialogLauncher
      draft="new-class"
      button={(openDialog) => (
        <Button className="h-11 px-4" onClick={openDialog}>
          <Plus className="size-4" />
          {t("add")}
        </Button>
      )}
      render={(dialog) => (
        <NewClassDialogContent
          {...dialog}
          teachers={teachers}
          catalog={catalog}
          systemDefaults={systemDefaults}
          rooms={rooms}
          roomLinks={roomLinks}
          terms={terms}
          noneLabel={noneLabel}
          defaults={defaults}
          lockedTeacher={lockedTeacher}
        />
      )}
    />
  );
}
