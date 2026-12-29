"use client";

import { MessageCircle, Printer } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";

import { FamilyCodeReveal } from "@/components/family/family-code-reveal";
import { ParentCodeSlip, printParentCodeSlip, type SlipTexts } from "@/components/family/parent-code-slip";
import { AnchorButton } from "@/components/shared/link-button";
import { Button } from "@/components/ui/button";
import { formatFamilyCodeForDisplay } from "@/lib/family-code";
import { familyJoinUrl, whatsAppShareUrl } from "@/lib/routes";

/** What the printed slip and the WhatsApp message say. `branchName`: the branch or workspace that made it; null on the student's own invitation. */
export type ParentCodeCopy = { branchName: string | null; studentName: string; ar: SlipTexts; en: SlipTexts };

/**
 * A parent code, wherever it was made (F3; BUG3, note 15 — the same everywhere):
 * the code, **Copy**, **Share on WhatsApp** (the join link, the code in its
 * fragment, to whomever the person picks) and **Print slip**. Always inside the
 * one-time window (`lib/ui/one-time-window.tsx`), so always in the browser.
 */
export function ParentCodeContent({ code, copy }: { code: string; copy: ParentCodeCopy }) {
  const t = useTranslations("Family.code");
  const joinUrl = familyJoinUrl(window.location.origin, useLocale() === "en" ? "en" : "ar", code);
  const words = { student: copy.studentName, url: joinUrl, code: formatFamilyCodeForDisplay(code) };
  const text = copy.branchName ? t("shareTextBranch", { ...words, branch: copy.branchName }) : t("shareText", words);
  return (
    <>
      <FamilyCodeReveal code={code}>
        <AnchorButton href={whatsAppShareUrl(text)} target="_blank" rel="noopener noreferrer" variant="default" className="w-full sm:w-auto">
          <MessageCircle className="size-4" aria-hidden />
          {t("whatsapp")}
        </AnchorButton>
        <Button type="button" variant="outline" className="w-full sm:w-auto" onClick={printParentCodeSlip}>
          <Printer className="size-4" aria-hidden />
          {t("print")}
        </Button>
      </FamilyCodeReveal>
      <ParentCodeSlip code={code} joinUrl={joinUrl} {...copy} />
    </>
  );
}
