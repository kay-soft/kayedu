"use client";

import { useTranslations } from "next-intl";

import { loadPicture, PictureButton, pictureCanvas, wrapText, type PictureKit } from "@/components/shared/picture-button";
import { BRAND_FULL } from "@/lib/brand-assets";

type Line = { label: string; value: string };

const WIDTH = 720;
const PAD = 48;
const LOGO_HEIGHT = 56;

type Receipt = {
  /** The payer's language: the picture's words and its direction. */
  lang: "ar" | "en";
  title: string;
  lines: Line[];
  amountLabel: string;
  amount: string;
  note: string;
};

async function drawReceipt({ lang, title, lines, amountLabel, amount, note }: Receipt, kit: PictureKit): Promise<HTMLCanvasElement | null> {
  const { token, font } = kit;
  const logo = await loadPicture(BRAND_FULL.src);
  const measure = document.createElement("canvas").getContext("2d");
  if (!measure) return null;

  const inner = WIDTH - PAD * 2;
  measure.font = font(600, 26);
  const rows = lines.map((line) => ({ label: line.label, value: wrapText(measure, line.value, inner * 0.6) }));
  measure.font = font(400, 20);
  const footer = wrapText(measure, note, inner);
  const rowHeight = (row: { value: string[] }) => row.value.length * 34 + 26;
  const height = PAD + LOGO_HEIGHT + 24 + 44 + 24 + rows.reduce((sum, row) => sum + rowHeight(row), 0) + 112 + footer.length * 28 + PAD;

  const made = pictureCanvas(WIDTH, height, kit, lang);
  if (!made) return null;
  const { canvas, context } = made;
  const [startX, endX] = lang === "ar" ? [WIDTH - PAD, PAD] : [PAD, WIDTH - PAD];
  const text = (value: string, x: number, y: number, align: CanvasTextAlign, color: string, face: string) => {
    context.font = face;
    context.fillStyle = color;
    context.textAlign = align;
    context.fillText(value, x, y);
  };
  const [primary, secondary, border] = [token("--text-primary"), token("--text-secondary"), token("--border")];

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
  return canvas;
}

/**
 * The receipt as a picture (D-SUB-7), drawn in the browser from the same lines
 * as the message and the print, in the light theme's colours.
 */
export function ReceiptPictureButton({ fileName, ...receipt }: Receipt & { fileName: string }) {
  const t = useTranslations("AdminBilling.receipt");
  return <PictureButton draw={(kit) => drawReceipt(receipt, kit)} fileName={fileName} label={t("picture")} saved={t("pictureSaved")} failed={t("pictureFailed")} />;
}
