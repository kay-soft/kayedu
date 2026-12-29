/**
 * Installs KayEdu's real logo (UI1, D-UI1-11; docs/11-logo-placement.md).
 *
 *   npm run brand:import               shows what it would do, writes nothing
 *   npm run brand:import -- --apply    writes the files
 *   npm run brand:import -- --from <folder>   reads another folder than brand-source/
 *
 * It trims empty edges, never stretches, never recolours and never turns a PNG
 * into an SVG. It refuses, with a plain message, a file that is missing, too
 * small, unreadable on its own background, or that has a background where it
 * must be transparent. Nothing is written unless every file could be made.
 *
 * BUG9 (D-BUG9-1, -2): one file for light backgrounds, one for dark ones, and a
 * wide one for the navy sidebar. No plate. Every icon is the whole logo.
 */
import { existsSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

// Next.js brings `sharp` with it (an optional package of its own). It is not a
// dependency of ours: naming it one marks its Linux files "development only" in
// the lockfile, and a production install would then leave them out.
const { default: sharp } = await import("sharp").catch(() => {
  console.error("\nSTOPPED. The picture tool is not installed. Run  npm install  and try again.\n");
  process.exit(1);
});

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const args = process.argv.slice(2);
const APPLY = args.includes("--apply");
const fromAt = args.indexOf("--from");
const SOURCE = fromAt >= 0 && args[fromAt + 1] ? resolve(args[fromAt + 1]) : join(ROOT, "brand-source");

/** The tallest place, the sign-in panel, draws it at 160px (docs/11): 480 stays sharp on every screen. */
const FULL_MIN_HEIGHT = 120;
const FULL_KEEP_HEIGHT = 480;
/** The sidebar draws the wide one about 100px tall. */
const WIDE_KEEP_HEIGHT = 300;
/** The largest icon is 512px with the logo on 84% of it, and nothing is ever enlarged. */
const ICON_MIN = 430;
/** The icon inside the app is drawn at 48px at most. */
const MARK_SIZE = 192;
const SHARE = { width: 1200, height: 630, safeWidth: 1000, safeHeight: 500 };

const NAVY = { r: 15, g: 23, b: 42 };
const WHITE = { r: 255, g: 255, b: 255 };
type Colour = typeof NAVY;

class Refusal extends Error {}

const notes: string[] = [];
const outputs: { path: string; bytes: Buffer | string; what: string }[] = [];
const removals: string[] = [];

type Box = { left: number; top: number; width: number; height: number };
type Artwork = { file: string; svg: string | null; png: Buffer; width: number; height: number };

function find(...names: string[]): string | null {
  const found = names.filter((name) => existsSync(join(SOURCE, name)));
  if (found.length > 1) throw new Refusal(`${found.join(" and ")} are both there. Keep one of them.`);
  return found[0] ?? null;
}

// ── Pixels ──────────────────────────────────────────────────────────────────

async function pixels(png: Buffer) {
  const { data, info } = await sharp(png).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  return { data, width: info.width, height: info.height };
}

/** The smallest box that holds every pixel you can see. */
async function visibleBox(png: Buffer): Promise<Box | null> {
  const { data, width, height } = await pixels(png);
  let left = width, top = height, right = -1, bottom = -1;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      if (data[(y * width + x) * 4 + 3] <= 8) continue;
      if (x < left) left = x;
      if (x > right) right = x;
      if (y < top) top = y;
      if (y > bottom) bottom = y;
    }
  }
  return right < 0 ? null : { left, top, width: right - left + 1, height: bottom - top + 1 };
}

const linear = (value: number) => {
  const c = value / 255;
  return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
};
const luminance = ({ r, g, b }: Colour) => 0.2126 * linear(r) + 0.7152 * linear(g) + 0.0722 * linear(b);

/** The part of the artwork (0 to 1) that would nearly disappear on this background. */
async function lostOn(png: Buffer, background: Colour): Promise<number> {
  const small = await sharp(png).resize({ width: 400, height: 400, fit: "inside", withoutEnlargement: true }).png().toBuffer();
  const { data } = await pixels(small);
  const back = luminance(background);
  let seen = 0, lost = 0;
  for (let i = 0; i < data.length; i += 4) {
    if (data[i + 3] < 128) continue;
    seen += 1;
    const front = luminance({ r: data[i], g: data[i + 1], b: data[i + 2] });
    if ((Math.max(front, back) + 0.05) / (Math.min(front, back) + 0.05) < 1.6) lost += 1;
  }
  return seen ? lost / seen : 1;
}

/** The one colour around the edge of a picture, or null when the edge is not one colour. */
async function edgeColour(png: Buffer): Promise<{ colour: Colour; even: boolean }> {
  const { data, width, height } = await pixels(png);
  const edge: Colour[] = [];
  const add = (x: number, y: number) => {
    const i = (y * width + x) * 4;
    edge.push({ r: data[i], g: data[i + 1], b: data[i + 2] });
  };
  for (let x = 0; x < width; x++) { add(x, 0); add(x, height - 1); }
  for (let y = 0; y < height; y++) { add(0, y); add(width - 1, y); }
  const middle = (key: keyof Colour) => edge.map((c) => c[key]).sort((a, b) => a - b)[edge.length >> 1];
  const colour = { r: middle("r"), g: middle("g"), b: middle("b") };
  const near = edge.filter((c) => Math.abs(c.r - colour.r) + Math.abs(c.g - colour.g) + Math.abs(c.b - colour.b) <= 24).length;
  return { colour, even: near / edge.length > 0.98 };
}

const hex = ({ r, g, b }: Colour) => `#${[r, g, b].map((v) => v.toString(16).padStart(2, "0")).join("")}`;

// ── Reading a transparent file ──────────────────────────────────────────────

function svgTag(svg: string, file: string): { tag: string; viewBox: [number, number, number, number] } {
  const tag = /<svg\b[^>]*>/.exec(svg)?.[0];
  if (!tag) throw new Refusal(`${file} is not a real SVG file.`);
  const box = /\bviewBox\s*=\s*["']([^"']+)["']/.exec(tag)?.[1].trim().split(/[\s,]+/).map(Number);
  if (box?.length === 4 && box.every(Number.isFinite) && box[2] > 0 && box[3] > 0) return { tag, viewBox: box as [number, number, number, number] };
  const side = (name: string) => Number.parseFloat(new RegExp(`\\s${name}\\s*=\\s*["']([\\d.]+)(?:px)?["']`).exec(tag)?.[1] ?? "");
  const [width, height] = [side("width"), side("height")];
  if (!(width > 0 && height > 0)) throw new Refusal(`${file} does not say its size (no viewBox). Export it again.`);
  return { tag, viewBox: [0, 0, width, height] };
}

function checkSvg(svg: string, file: string) {
  if (/<script\b|\son[a-z]+\s*=|<foreignObject\b/i.test(svg)) throw new Refusal(`${file} contains code. Export it again as a plain SVG.`);
  if (/(?:href|src)\s*=\s*["']\s*(?!#|data:image\/)[^"'\s]/i.test(svg) || /url\(\s*["']?\s*(?!#|data:)[^)\s]/i.test(svg) || /@import/i.test(svg)) {
    throw new Refusal(`${file} loads something from another file or website. Export it again with everything inside.`);
  }
  if (/<text\b/i.test(svg)) throw new Refusal(`${file} has live text, which shows in the wrong font. Export it with the text turned into shapes ("outline text").`);
  if (/<image\b/i.test(svg)) notes.push(`${file} is an SVG with a picture inside, so it is no sharper than a PNG.`);
}

/** Reads a file that must be transparent, and trims its empty edges. */
async function transparent(file: string): Promise<Artwork> {
  const bytes = readFileSync(join(SOURCE, file));
  let svg = file.endsWith(".svg") ? bytes.toString("utf8") : null;
  let png: Buffer;
  let scale = 1;
  let box: Box | null;

  try {
    if (svg) {
      checkSvg(svg, file);
      const { viewBox } = svgTag(svg, file);
      // Drawn large enough to find the edges to a fraction of a percent.
      scale = 2000 / Math.max(viewBox[2], viewBox[3]);
      const sized = resizeSvg(svg, file, viewBox, viewBox[2] * scale, viewBox[3] * scale);
      png = await sharp(Buffer.from(sized)).ensureAlpha().png().toBuffer();
    } else {
      png = await sharp(bytes).rotate().ensureAlpha().toColourspace("srgb").png().toBuffer();
    }
    box = await visibleBox(png);
  } catch (error) {
    if (error instanceof Refusal) throw error;
    throw new Refusal(`${file} could not be read as a picture.`);
  }
  if (!box) throw new Refusal(`${file} is empty.`);

  const { data, width, height } = await pixels(png);
  const corners = [0, width - 1, (height - 1) * width, height * width - 1];
  if (corners.every((at) => data[at * 4 + 3] > 8)) {
    throw new Refusal(`${file} is not transparent: it has a background. Export it with a transparent background (a grey and white pattern drawn into the picture is also a background).`);
  }

  png = await sharp(png).extract(box).png().toBuffer();
  if (svg) {
    const { viewBox } = svgTag(svg, file);
    const cut: [number, number, number, number] = [viewBox[0] + box.left / scale, viewBox[1] + box.top / scale, box.width / scale, box.height / scale];
    svg = resizeSvg(svg, file, cut, cut[2], cut[3]);
  }
  return { file, svg, png, width: box.width, height: box.height };
}

/** The same drawing with another window onto it. The shapes themselves are never touched. */
function resizeSvg(svg: string, file: string, viewBox: number[], width: number, height: number): string {
  const { tag } = svgTag(svg, file);
  const round = (value: number) => Number(value.toFixed(3));
  const bare = tag.replace(/\s(?:viewBox|width|height|preserveAspectRatio)\s*=\s*(?:"[^"]*"|'[^']*')/g, "");
  return svg.replace(tag, bare.replace(/^<svg/, `<svg viewBox="${viewBox.map(round).join(" ")}" width="${round(width)}" height="${round(height)}"`));
}

// ── Making the files ────────────────────────────────────────────────────────

/** `picture` inside a canvas of this size, in the middle, never stretched. */
async function onCanvas(picture: Buffer, canvas: { width: number; height: number }, inside: { width: number; height: number }, background: Colour | null) {
  const fitted = await sharp(picture).resize({ width: Math.round(inside.width), height: Math.round(inside.height), fit: "inside" }).png().toBuffer();
  const made = sharp({
    create: { width: canvas.width, height: canvas.height, channels: 4, background: background ? { ...background, alpha: 1 } : { r: 0, g: 0, b: 0, alpha: 0 } },
  }).composite([{ input: fitted, gravity: "centre" }]);
  const png = await made.png().toBuffer();
  return background ? sharp(png).removeAlpha().png({ compressionLevel: 9 }).toBuffer() : sharp(png).png({ compressionLevel: 9 }).toBuffer();
}

/** An .ico is a small table and then one PNG for each size. */
function ico(images: { size: number; png: Buffer }[]): Buffer {
  const head = Buffer.alloc(6 + images.length * 16);
  head.writeUInt16LE(1, 2);
  head.writeUInt16LE(images.length, 4);
  let offset = head.length;
  images.forEach(({ size, png }, index) => {
    const at = 6 + index * 16;
    head.writeUInt8(size, at);
    head.writeUInt8(size, at + 1);
    head.writeUInt16LE(1, at + 4);
    head.writeUInt16LE(32, at + 6);
    head.writeUInt32LE(png.length, at + 8);
    head.writeUInt32LE(offset, at + 12);
    offset += png.length;
  });
  return Buffer.concat([head, ...images.map((image) => image.png)]);
}

type Written = { src: string; width: number; height: number };

/** Writes one brand file as .svg or .png and clears the other kind away. */
function brandFile(name: string, kind: "svg" | "png", bytes: Buffer | string, width: number, height: number, what: string): Written {
  const other = `public/brand/${name}.${kind === "svg" ? "png" : "svg"}`;
  if (existsSync(join(ROOT, other))) removals.push(other);
  outputs.push({ path: `public/brand/${name}.${kind}`, bytes, what });
  const round = (value: number) => Number(value.toFixed(2));
  return { src: `/brand/${name}.${kind}`, width: round(width), height: round(height) };
}

async function fullLogo(name: string, art: Artwork, keepHeight = FULL_KEEP_HEIGHT): Promise<Written> {
  const shape = art.width / art.height;
  if (shape > 12) throw new Refusal(`${art.file} is ${shape.toFixed(1)} times wider than it is tall. Nothing that thin can be read; use a less wide version.`);
  if (shape > 7) notes.push(`${art.file} is very wide (${shape.toFixed(1)} : 1). It is made smaller, whole, wherever it would push other things out.`);
  if (art.svg) {
    const { viewBox } = svgTag(art.svg, art.file);
    return brandFile(name, "svg", art.svg, viewBox[2], viewBox[3], "the SVG itself, empty edges cut");
  }
  if (art.height < FULL_MIN_HEIGHT) {
    throw new Refusal(`${art.file} is too small: ${art.width} x ${art.height}px after its empty edges are cut. It must be at least ${FULL_MIN_HEIGHT}px tall.`);
  }
  const { data, info } = await sharp(art.png).resize({ height: keepHeight, withoutEnlargement: true }).png({ compressionLevel: 9 }).toBuffer({ resolveWithObject: true });
  return brandFile(name, "png", data, info.width, info.height, `${info.width} x ${info.height}px, empty edges cut`);
}

/** Every picture that has the app's own background is on this one colour: the founder's, from the picture with a background. */
async function brandBackground(whole: Buffer | null): Promise<{ colour: Colour; even: boolean }> {
  return whole ? edgeColour(whole) : { colour: NAVY, even: true };
}

/** The logo in the middle of a square of its own colour, with round corners when nothing else will cut them. */
async function appIcon(logo: Buffer, size: number, colour: Colour, { part, round }: { part: number; round: boolean }): Promise<Buffer> {
  const side = Math.max(1, Math.round(size * part));
  const square = await onCanvas(logo, { width: size, height: size }, { width: side, height: side }, colour);
  if (!round) return square;
  const corner = Math.round(size * 0.2);
  const mask = Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}"><rect width="${size}" height="${size}" rx="${corner}"/></svg>`);
  return sharp(square).ensureAlpha().composite([{ input: mask, blend: "dest-in" }]).png({ compressionLevel: 9 }).toBuffer();
}

async function main() {
  console.log(`\nKayEdu logo: reading ${SOURCE}\n`);
  if (!existsSync(SOURCE)) throw new Refusal("That folder does not exist.");

  const pair = (name: string) => find(`${name}.svg`, `${name}.png`);
  const names = {
    "KAYEDU-logo-light-mode": pair("KAYEDU-logo-light-mode"),
    "KAYEDU-logo-transparent": pair("KAYEDU-logo-transparent"),
    "KAYEDU-horizontal-transparent": pair("KAYEDU-horizontal-transparent"),
    "logo-with-background": find("logo-with-background.png"),
  };
  for (const [name, file] of Object.entries(names)) console.log(`  ${file ? "found  " : "missing"}  ${file ?? name}`);
  const lightFile = names["KAYEDU-logo-light-mode"];
  const darkFile = names["KAYEDU-logo-transparent"];
  const wideFile = names["KAYEDU-horizontal-transparent"];
  if (!lightFile || !darkFile || !wideFile) {
    const missing = Object.entries(names).filter(([name, file]) => !file && name !== "logo-with-background").map(([name]) => name);
    throw new Refusal(`Put ${missing.join(", and ")} (.svg or .png) in the folder first. brand-source/README.md says how it should look.`);
  }

  // The background decides which one is drawn (BUG9): each must read on its own.
  const onLight = await transparent(lightFile);
  const onDark = await transparent(darkFile);
  const wide = await transparent(wideFile);
  if ((await lostOn(onLight.png, WHITE)) > 0.2) throw new Refusal(`Part of ${lightFile} nearly disappears on white. Is it the version for dark backgrounds?`);
  if ((await lostOn(onDark.png, NAVY)) > 0.2) throw new Refusal(`Part of ${darkFile} nearly disappears on navy. Is it the version for light backgrounds?`);
  if ((await lostOn(wide.png, NAVY)) > 0.2) throw new Refusal(`Part of ${wideFile} nearly disappears on navy. It is drawn on the navy sidebar.`);
  if (wide.width / wide.height < 1.5) throw new Refusal(`${wideFile} is not wider than it is tall. It must have the icon beside the name.`);

  const lightAsset = await fullLogo("kayedu-logo", onLight);
  const darkAsset = await fullLogo("kayedu-logo-on-dark", onDark);
  const wideAsset = await fullLogo("kayedu-horizontal-on-dark", wide, WIDE_KEEP_HEIGHT);

  // The icon: the whole logo in a square, on nothing, for each background.
  const mark = async (name: string, art: Artwork): Promise<Written> => {
    if (art.svg) {
      const { viewBox } = svgTag(art.svg, art.file);
      const side = Math.max(viewBox[2], viewBox[3]);
      const square = [viewBox[0] - (side - viewBox[2]) / 2, viewBox[1] - (side - viewBox[3]) / 2, side, side];
      return brandFile(name, "svg", resizeSvg(art.svg, art.file, square, side, side), side, side, "the SVG itself, in a square");
    }
    const size = { width: MARK_SIZE, height: MARK_SIZE };
    return brandFile(name, "png", await onCanvas(art.png, size, size, null), MARK_SIZE, MARK_SIZE, `${MARK_SIZE} x ${MARK_SIZE}px: the whole logo in a square`);
  };
  const markAsset = await mark("kayedu-mark", onLight);
  const markDarkAsset = await mark("kayedu-mark-on-dark", onDark);

  // The app's icons sit on their own colour, so they read on any tab bar or home screen.
  const withBackground = names["logo-with-background"];
  const whole = withBackground ? await sharp(readFileSync(join(SOURCE, withBackground))).rotate().flatten({ background: "#ffffff" }).png().toBuffer() : null;
  const edge = await brandBackground(whole);
  const colour = edge.even && (await lostOn(onDark.png, edge.colour)) <= 0.2 ? edge.colour : NAVY;
  const height = Math.max(onDark.width, onDark.height);
  if (!onDark.svg && height < ICON_MIN) throw new Refusal(`${darkFile} is too small for the icons: ${onDark.width} x ${onDark.height}px after its empty edges are cut. It must be at least ${ICON_MIN}px.`);
  const tile = (size: number) => appIcon(onDark.png, size, colour, { part: size <= 48 ? 0.94 : 0.84, round: true });
  outputs.push({
    path: "app/favicon.ico",
    bytes: ico(await Promise.all([16, 32, 48].map(async (size) => ({ size, png: await tile(size) })))),
    what: `16, 32 and 48px on ${hex(colour)}: the browser tab`,
  });
  outputs.push({ path: "app/icon.png", bytes: await tile(192), what: `192 x 192px on ${hex(colour)}: the browser tab on sharp screens` });
  outputs.push({ path: "app/apple-icon.png", bytes: await appIcon(onDark.png, 180, colour, { part: 0.78, round: false }), what: `180 x 180px on ${hex(colour)}: an iPhone's home screen, which rounds it` });
  for (const size of [192, 512]) {
    outputs.push({ path: `public/brand/kayedu-icon-${size}.png`, bytes: await tile(size), what: `${size} x ${size}px on ${hex(colour)}: the installed app` });
  }
  // Android cuts this one to its own shape. The logo stays inside the middle circle, 80% wide, that is never cut.
  const corner = Math.hypot(onDark.width, onDark.height) / height;
  outputs.push({
    path: "public/brand/kayedu-icon-maskable-512.png",
    bytes: await appIcon(onDark.png, 512, colour, { part: Math.floor((0.8 / corner) * 100) / 100, round: false }),
    what: `512 x 512px on ${hex(colour)}: Android's home screen, which cuts its own shape`,
  });

  if (whole && withBackground) {
    const meta = await sharp(whole).metadata();
    if (Math.max(meta.width / SHARE.width, meta.height / SHARE.height) < 0.5) throw new Refusal(`${withBackground} is too small: ${meta.width} x ${meta.height}px. It must be at least 600px wide; 1200 x 630px is best.`);
    if (edge.even) {
      const art = await sharp(whole).trim({ background: edge.colour, threshold: 24 }).png().toBuffer();
      outputs.push({ path: "app/opengraph-image.png", bytes: await onCanvas(art, SHARE, { width: SHARE.safeWidth, height: SHARE.safeHeight }, edge.colour), what: `1200 x 630px on ${hex(edge.colour)}: a shared link` });
    } else {
      notes.push(`${withBackground} has no single edge colour, so the whole picture is kept and any space around it is filled with ${hex(edge.colour)}.`);
      outputs.push({ path: "app/opengraph-image.png", bytes: await onCanvas(whole, SHARE, SHARE, edge.colour), what: "1200 x 630px, the whole picture: a shared link" });
    }
  } else {
    notes.push(`There is no logo-with-background, so the shared-link picture is the logo on ${hex(colour)}.`);
    outputs.push({ path: "app/opengraph-image.png", bytes: await onCanvas(onDark.png, SHARE, { width: 800, height: 400 }, colour), what: `1200 x 630px on ${hex(colour)}: a shared link` });
  }

  const asset = (value: Written) => `{ src: "${value.src}", width: ${value.width}, height: ${value.height} }`;
  let generated = readFileSync(join(ROOT, "lib/brand-assets.ts"), "utf8");
  for (const [name, value] of Object.entries({
    BRAND_FULL: asset(lightAsset),
    BRAND_FULL_ON_DARK: asset(darkAsset),
    BRAND_HORIZONTAL_ON_DARK: asset(wideAsset),
    BRAND_MARK: asset(markAsset),
    BRAND_MARK_ON_DARK: asset(markDarkAsset),
    BRAND_ICON_BACKGROUND: `"${hex(colour)}"`,
  })) {
    const line = new RegExp(`(export const ${name}(?:: BrandAsset)? = ).*;`);
    if (!line.test(generated)) throw new Refusal(`lib/brand-assets.ts has no line for ${name}. Restore the file with git and try again.`);
    generated = generated.replace(line, `$1${value};`);
  }
  outputs.push({ path: "lib/brand-assets.ts", bytes: generated, what: "the logo's real proportions, for the page layout" });

  console.log(`\n${APPLY ? "Writing" : "It would write"}:`);
  for (const { path, what } of outputs) console.log(`  ${path.padEnd(36)} ${what}`);
  for (const path of removals) console.log(`  ${path.padEnd(36)} removed (no longer used)`);
  if (notes.length) console.log(`\nPlease note:\n${notes.map((note) => `  - ${note}`).join("\n")}`);

  if (!APPLY) {
    console.log("\nNothing was changed. To install the logo:  npm run brand:import -- --apply\n");
    return;
  }
  for (const { path, bytes } of outputs) writeFileSync(join(ROOT, path), bytes);
  for (const path of removals) rmSync(join(ROOT, path));
  console.log("\nDone. Look at the places listed in docs/11-logo-placement.md, then commit the files.\n");
}

main().catch((error: unknown) => {
  if (error instanceof Refusal) console.error(`\nSTOPPED. ${error.message}\nNothing was changed.\n`);
  else console.error(error);
  process.exitCode = 1;
});
