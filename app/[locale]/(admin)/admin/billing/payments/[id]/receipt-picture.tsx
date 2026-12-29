"use client";

import { useRef, useState } from "react";
import { ImageDown } from "lucide-react";
import { useTranslations } from "next-intl";

import { Button } from "@/components/ui/button";
import { Spinner } from "@/components/ui/spinner";
import { notify } from "@/components/ui/toast";
import { BRAND_FULL } from "@/lib/brand-assets";

type Line = { label: string; value: string };

const WIDTH = 720;
const PAD = 48;
const LOGO_HEIGHT = 56;

/** Breaks a text into lines no wider than `max`; one very long word stays whole. */
function wrap(context: CanvasRenderingContext2D, text: string, max: number): string[] {
  const lines: string[] = [];
  for (const word of text.split(" ")) {
    const last = lines[lines.length - 1];
    if (last !== undefined && context.measureText(`${last} ${word}`).width <= max) lines[lines.length - 1] = `${last} ${word}`;
    else lines.push(word);
  }
  return lines;
}

function loadLogo(): Promise<HTMLImageElement | null> {
  return new Promise((resolve) => {
    const image = new Image();
    image.onload = () => resolve(image);
    image.onerror = () => resolve(null);
    image.src = BRAND_FULL.src;
  });
}

/**
 * The receipt as a picture (D-SUB-7), drawn in the browser from the same lines
 * as the message and the print. A phone opens its share window, so it goes to
 * WhatsApp in two taps; a computer saves the file. Its colours are the light
 * theme's tokens, read from the page.
 */
export function ReceiptPictureButton({
  lang,
  title,
  lines,
  amountLabel,
  amount,
  note,
  fileName,
}: {
  /** The payer's language: the picture's words and its direction. */
  lang: "ar" | "en";
  title: string;
  lines: Line[];
  amountLabel: string;
  amount: string;
  note: string;
  fileName: string;
}) {
  const t = useTranslations("AdminBilling.receipt");
  const probe = useRef<HTMLSpanElement>(null);
  const [busy, setBusy] = useState(false);

  async function draw(): Promise<Blob | null> {
    const styles = getComputedStyle(probe.current!);
    const token = (name: string) => styles.getPropertyValue(name).trim();
    const font = (weight: number, size: number) => `${weight} ${size}px ${styles.fontFamily}`;
    await document.fonts.ready;
    const logo = await loadLogo();
    const canvas = document.createElement("canvas");
    const context = canvas.getContext("2d");
    if (!context) return null;

    const inner = WIDTH - PAD * 2;
    const valueWidth = inner * 0.6;
    context.font = font(600, 26);
    const rows = lines.map((line) => ({ label: line.label, value: wrap(context, line.value, valueWidth) }));
    context.font = font(400, 20);
    const footer = wrap(context, note, inner);
    const rowHeight = (row: { value: string[] }) => row.value.length * 34 + 26;
    const height = PAD + LOGO_HEIGHT + 24 + 44 + 24 + rows.reduce((sum, row) => sum + rowHeight(row), 0) + 112 + footer.length * 28 + PAD;

    canvas.width = WIDTH * 2;
    canvas.height = height * 2;
    context.scale(2, 2);
    context.direction = lang === "ar" ? "rtl" : "ltr";
    context.textBaseline = "top";
    const [startX, endX] = lang === "ar" ? [WIDTH - PAD, PAD] : [PAD, WIDTH - PAD];
    const text = (value: string, x: number, y: number, align: CanvasTextAlign, color: string, face: string) => {
      context.font = face;
      context.fillStyle = color;
      context.textAlign = align;
      context.fillText(value, x, y);
    };
    const [primary, secondary, border] = [token("--text-primary"), token("--text-secondary"), token("--border")];

    context.fillStyle = token("--surface");
    context.fillRect(0, 0, WIDTH, height);
    let y = PAD;
    if (logo) {
      const logoWidth = (LOGO_HEIGHT * BRAND_FULL.width) / BRAND_FULL.height;
      context.drawImage(logo, lang === "ar" ? startX - logoWidth : startX, y, logoWidth, LOGO_HEIGHT);
    }
    y += LOGO_HEIGHT + 24;
    text(title, startX, y, "start", primary, font(700, 32));
    y += 44 + 24;
    for (const row of rows) {
      context.fillStyle = border;
      context.fillRect(PAD, y - 13, inner, 1);
      text(row.label, startX, y + 3, "start", secondary, font(400, 22));
      for (const [index, line] of row.value.entries()) text(line, endX, y + index * 34, "end", primary, font(600, 26));
      y += rowHeight(row);
    }
    context.strokeStyle = primary;
    context.lineWidth = 2;
    context.strokeRect(PAD, y, inner, 80);
    const inset = lang === "ar" ? -24 : 24;
    text(amountLabel, startX + inset, y + 28, "start", primary, font(600, 24));
    text(amount, endX - inset, y + 22, "end", primary, font(700, 34));
    y += 112;
    for (const line of footer) {
      text(line, startX, y, "start", secondary, font(400, 20));
      y += 28;
    }
    return new Promise((resolve) => canvas.toBlob(resolve, "image/png"));
  }

  async function open() {
    if (busy) return;
    setBusy(true);
    try {
      const blob = await draw();
      if (!blob) throw new Error("no picture");
      const file = new File([blob], `${fileName}.png`, { type: "image/png" });
      if (navigator.canShare?.({ files: [file] })) {
        try {
          await navigator.share({ files: [file] });
          return;
        } catch (cause) {
          // Closed by the person: nothing more to do. Refused by the device: save it instead.
          if (cause instanceof DOMException && cause.name === "AbortError") return;
        }
      }
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = file.name;
      link.click();
      setTimeout(() => URL.revokeObjectURL(url), 10_000);
      notify("success", t("pictureSaved"));
    } catch {
      notify("error", t("pictureFailed"));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Button type="button" variant="outline" className="h-11 w-full sm:w-auto" onClick={open} disabled={busy}>
      {busy ? <Spinner /> : <ImageDown className="size-4" aria-hidden />}
      {t("picture")}
      <span ref={probe} hidden className="theme-light font-sans" />
    </Button>
  );
}
