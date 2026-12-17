import { MAX_SIGNATURE_BYTES } from "@/lib/storage-paths";

/**
 * Turns a drawn or chosen signature into the small PNG the server takes (AA7,
 * D-AA7-2): the empty edges trimmed off, at most 1000 pixels wide, 200 KB or
 * less. Browser only. The server still reads the bytes and refuses anything
 * that is not such a PNG (`readSignatureImage`, lib/db/storage.ts).
 */

const MAX_WIDTH = 1000;
const MAX_HEIGHT = 400;
/** Room kept around the ink, pixels. */
const PADDING = 6;

/** Transparent, or so close to white it is the paper. */
function isPaper(data: Uint8ClampedArray, index: number): boolean {
  return data[index + 3] < 16 || (data[index] > 244 && data[index + 1] > 244 && data[index + 2] > 244);
}

/** The box holding the ink, or null for an empty picture. */
export function inkBounds(
  data: Uint8ClampedArray,
  width: number,
  height: number,
): { x: number; y: number; width: number; height: number } | null {
  let left = width;
  let right = -1;
  let top = height;
  let bottom = -1;
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      if (isPaper(data, (y * width + x) * 4)) continue;
      if (x < left) left = x;
      if (x > right) right = x;
      if (y < top) top = y;
      if (y > bottom) bottom = y;
    }
  }
  if (right < 0) return null;
  const x = Math.max(0, left - PADDING);
  const y = Math.max(0, top - PADDING);
  return {
    x,
    y,
    width: Math.min(width, right + PADDING + 1) - x,
    height: Math.min(height, bottom + PADDING + 1) - y,
  };
}

function canvasOf(width: number, height: number): { canvas: HTMLCanvasElement; context: CanvasRenderingContext2D } | null {
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(width));
  canvas.height = Math.max(1, Math.round(height));
  const context = canvas.getContext("2d", { willReadFrequently: true });
  return context ? { canvas, context } : null;
}

export type SignatureImageResult = { ok: true; file: File } | { ok: false; error: "signatureMissing" | "signatureType" | "signatureTooLarge" };

/** Trims, shrinks and encodes whatever `source` shows. */
export async function signaturePng(source: HTMLCanvasElement | ImageBitmap): Promise<SignatureImageResult> {
  // Read at a size a phone can hold, whatever was chosen.
  const fit = Math.min(1, (MAX_WIDTH * 2) / source.width, (MAX_HEIGHT * 4) / source.height);
  const whole = canvasOf(source.width * fit, source.height * fit);
  if (!whole) return { ok: false, error: "signatureType" };
  whole.context.drawImage(source, 0, 0, whole.canvas.width, whole.canvas.height);
  const { data } = whole.context.getImageData(0, 0, whole.canvas.width, whole.canvas.height);
  const box = inkBounds(data, whole.canvas.width, whole.canvas.height);
  if (!box) return { ok: false, error: "signatureMissing" };

  let scale = Math.min(1, MAX_WIDTH / box.width, MAX_HEIGHT / box.height);
  for (let attempt = 0; attempt < 6; attempt += 1, scale *= 0.7) {
    const cut = canvasOf(box.width * scale, box.height * scale);
    if (!cut) break;
    cut.context.drawImage(whole.canvas, box.x, box.y, box.width, box.height, 0, 0, cut.canvas.width, cut.canvas.height);
    const blob = await new Promise<Blob | null>((resolve) => cut.canvas.toBlob(resolve, "image/png"));
    if (blob && blob.size <= MAX_SIGNATURE_BYTES) {
      return { ok: true, file: new File([blob], "signature.png", { type: "image/png" }) };
    }
  }
  return { ok: false, error: "signatureTooLarge" };
}

/** The same, for a chosen file. PNG only: a photo of paper has no clean edge to print. */
export async function signaturePngFromFile(file: File): Promise<SignatureImageResult> {
  if (file.type !== "image/png") return { ok: false, error: "signatureType" };
  let bitmap: ImageBitmap;
  try {
    bitmap = await createImageBitmap(file);
  } catch {
    return { ok: false, error: "signatureType" };
  }
  try {
    return await signaturePng(bitmap);
  } finally {
    bitmap.close();
  }
}
