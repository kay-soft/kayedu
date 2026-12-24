"use client";

import { useState } from "react";
import { useTranslations } from "next-intl";

import { FieldError } from "@/components/shared/form-message";
import { Radio } from "@/components/ui/radio";
import { cn } from "@/lib/utils";
import { WORKSPACE_COLORS } from "@/lib/workspace-colors";

/**
 * The ten workspace colours as a radio group (AA10, T32, D-AA10-1; docs/04 §2
 * "Workspace colours") — New workspace and Settings → Colour. Each swatch is a
 * 44px target, named for screen readers ("Blue", "Teal" …) and ringed in the
 * text colour when picked, so the choice never rests on colour alone. Posts
 * `color`, the light value; the server accepts only the ten.
 */
export function WorkspaceColorPicker({
  idPrefix,
  defaultValue,
  disabled,
  error,
}: {
  idPrefix: string;
  defaultValue: string;
  disabled?: boolean;
  error?: string;
}) {
  const t = useTranslations("Workspaces.colors");
  const errorId = `${idPrefix}-color-error`;
  // Held here so a refused save keeps the colour that was picked (AA13).
  const [picked, setPicked] = useState(defaultValue);
  return (
    <fieldset className="flex flex-col gap-2" aria-describedby={error ? errorId : undefined} disabled={disabled}>
      <legend className="mb-1 text-sm font-medium text-text-primary">{t("label")}</legend>
      <p className="text-xs text-text-secondary">{t("hint")}</p>
      <div className="flex flex-wrap gap-1">
        {WORKSPACE_COLORS.map((color) => (
          <label key={color.hex} className="relative flex size-11 cursor-pointer items-center justify-center rounded-lg has-disabled:cursor-not-allowed">
            <Radio
              name="color"
              value={color.hex}
              checked={picked === color.hex}
              onChange={() => setPicked(color.hex)}
              className="peer sr-only"
              aria-label={t(color.key)}
            />
            <span
              aria-hidden
              className={cn(
                "size-8 rounded-full ring-offset-2 ring-offset-surface transition-ui peer-checked:ring-[3px] peer-checked:ring-text-primary peer-focus-visible:ring-2 peer-focus-visible:ring-ring",
                color.bg,
              )}
            />
          </label>
        ))}
      </div>
      {error ? <FieldError id={errorId}>{error}</FieldError> : null}
    </fieldset>
  );
}
