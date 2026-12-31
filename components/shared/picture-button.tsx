"use client";

import { useRef, useState } from "react";
import { ImageDown } from "lucide-react";

import { Button } from "@/components/ui/button";
import { Spinner } from "@/components/ui/spinner";
import { notify } from "@/components/ui/toast";

/** What a drawing asks the page for: the light theme's tokens and the app's own font. */
export type PictureKit = {
  token: (name: string) => string;
  font: (weight: number, size: number) => string;
};

/** Breaks a text into lines no wider than `max`; a single word wider than that is cut where it must. */
export function wrapText(context: CanvasRenderingContext2D, text: string, max: number): string[] {
  const lines: string[] = [];
  const fits = (value: string) => context.measureText(value).width <= max;
  for (const word of text.split(/\s+/).filter(Boolean)) {
    const last = lines[lines.length - 1];
    if (last !== undefined && fits(`${last} ${word}`)) {
      lines[lines.length - 1] = `${last} ${word}`;
      continue;
    }
    let rest = word;
    while (!fits(rest) && rest.length > 1) {
      let end = rest.length - 1;
      while (end > 1 && !fits(rest.slice(0, end))) end -= 1;
      lines.push(rest.slice(0, end));
      rest = rest.slice(end);
    }
    lines.push(rest);
  }
  return lines;
}

/** A picture of this app or a `data:` one; null when it cannot be shown. */
export function loadPicture(src: string): Promise<HTMLImageElement | null> {
  return new Promise((resolve) => {
    const image = new Image();
    image.onload = () => resolve(image);
    image.onerror = () => resolve(null);
    image.src = src;
  });
}

/** Phones refuse a canvas with more pixels than this. */
const MOST_PIXELS = 16_000_000;

/** A white canvas `width` by `height`, drawn at twice the size where the device allows it. */
export function pictureCanvas(width: number, height: number, kit: PictureKit, lang: "ar" | "en") {
  const canvas = document.createElement("canvas");
  const context = canvas.getContext("2d");
  if (!context) return null;
  const scale = Math.min(2, Math.sqrt(MOST_PIXELS / (width * height)));
  canvas.width = Math.floor(width * scale);
  canvas.height = Math.floor(height * scale);
  context.scale(scale, scale);
  context.direction = lang === "ar" ? "rtl" : "ltr";
  context.textBaseline = "top";
  context.fillStyle = kit.token("--bg-surface");
  context.fillRect(0, 0, width, height);
  return { canvas, context };
}

/**
 * **"Share as picture"** (D-SUB-7; ADD4, D-ADD4-5): `draw` makes the picture in
 * the browser, a phone opens its share window with it — WhatsApp in two taps —
 * and a computer saves the file. Nothing is sent to a server.
 */
export function PictureButton({
  draw,
  fileName,
  label,
  saved,
  failed,
  variant = "outline",
}: {
  draw: (kit: PictureKit) => Promise<HTMLCanvasElement | null>;
  fileName: string;
  label: string;
  saved: string;
  failed: string;
  variant?: "outline" | "default";
}) {
  const probe = useRef<HTMLSpanElement>(null);
  const [busy, setBusy] = useState(false);

  async function open() {
    if (busy) return;
    setBusy(true);
    try {
      const styles = getComputedStyle(probe.current!);
      await document.fonts.ready;
      const canvas = await draw({
        token: (name) => styles.getPropertyValue(name).trim(),
        font: (weight, size) => `${weight} ${size}px ${styles.fontFamily}`,
      });
      const blob = await new Promise<Blob | null>((resolve) => (canvas ? canvas.toBlob(resolve, "image/png") : resolve(null)));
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
      notify("success", saved);
    } catch {
      notify("error", failed);
    } finally {
      setBusy(false);
    }
  }

  return (
    <Button type="button" variant={variant} className="h-11 w-full gap-2 sm:w-auto" onClick={open} disabled={busy}>
      {busy ? <Spinner /> : <ImageDown className="size-4" aria-hidden />}
      {label}
      <span ref={probe} hidden className="theme-light font-sans" />
    </Button>
  );
}
