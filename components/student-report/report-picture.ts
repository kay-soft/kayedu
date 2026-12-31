import { loadPicture, pictureCanvas, wrapText, type PictureKit } from "@/components/shared/picture-button";
import { BRAND_MARK } from "@/lib/brand-assets";
import { readableOn } from "@/lib/brand-color";
import { centerInitial } from "@/lib/initials";
import type { ReportTone, ReportView } from "@/lib/parent-report";

const WIDTH = 720;
const PAD = 44;
const INNER = WIDTH - PAD * 2;
const LOGO = 72;
/** Each of Present, Late and Absent. */
const COLUMN = 88;

/** The sheet's colours (`report-sheet.tsx`), as the tokens they are. */
const TONE: Record<ReportTone, string> = {
  good: "--success-fg",
  warn: "--warning-fg",
  bad: "--danger-fg",
  info: "--info-fg",
  plain: "--text-primary",
  muted: "--text-secondary",
};

/**
 * The report as a picture (ADD4, D-ADD4-5), drawn from the same finished view as
 * the paper. `draw` runs twice over the same steps: once with nothing under the
 * pen, to learn the height, and once on a canvas of that height.
 */
export async function drawReport(view: ReportView, comment: string, kit: PictureKit): Promise<HTMLCanvasElement | null> {
  const [logo, mark] = await Promise.all([view.sender.logo ? loadPicture(view.sender.logo) : null, loadPicture(BRAND_MARK.src)]);
  const rehearsal = pictureCanvas(1, 1, kit, view.lang);
  if (!rehearsal) return null;
  const height = drawOn(rehearsal.context, false);
  const made = pictureCanvas(WIDTH, height, kit, view.lang);
  if (!made) return null;
  drawOn(made.context, true);
  return made.canvas;

  function drawOn(context: CanvasRenderingContext2D, pen: boolean): number {
    const { token, font } = kit;
    const rtl = view.dir === "rtl";
    const { sender, attendance, notebook } = view;
    /** Distances are measured from the side the language starts on. */
    const x = (fromStart: number) => (rtl ? WIDTH - PAD - fromStart : PAD + fromStart);
    const box = (fromStart: number, width: number) => (rtl ? x(fromStart) - width : x(fromStart));
    let y = PAD;

    const line = (value: string, at: number, top: number, face: string, tone: string, align: CanvasTextAlign = "start") => {
      if (!pen) return;
      context.font = face;
      context.fillStyle = token(tone);
      context.textAlign = align;
      context.fillText(value, x(at), top);
    };
    const rule = (color: string, thickness = 1) => {
      if (!pen) return;
      context.fillStyle = color;
      context.fillRect(PAD, y, INNER, thickness);
    };
    const wrapped = (value: string, face: string, width: number) => {
      context.font = face;
      return wrapText(context, value, width);
    };
    /** Lines under each other; answers how tall they are. */
    const block = (value: string, at: number, top: number, face: string, tone: string, width: number, leading: number) => {
      const lines = wrapped(value, face, width);
      lines.forEach((text, index) => line(text, at, top + index * leading, face, tone));
      return lines.length * leading;
    };
    const heading = (value: string) => {
      line(value, 0, y, font(700, 25), "--text-primary");
      y += 38;
    };
    const empty = (value: string) => {
      y += block(value, 0, y, font(400, 21), "--text-secondary", INNER, 30) + 6;
    };

    // Whose paper it is.
    const face = font(700, 28);
    const senderLines = wrapped(sender.name, face, INNER - LOGO - 20);
    const top = Math.max(LOGO, senderLines.length * 38);
    if (pen) {
      const [left, up] = [box(0, LOGO), y + (top - LOGO) / 2];
      context.save();
      context.beginPath();
      context.roundRect(left, up, LOGO, LOGO, 14);
      context.clip();
      if (logo) {
        const side = Math.min(logo.naturalWidth, logo.naturalHeight);
        context.drawImage(logo, (logo.naturalWidth - side) / 2, (logo.naturalHeight - side) / 2, side, side, left, up, LOGO, LOGO);
      } else {
        context.fillStyle = sender.themeColor;
        context.fillRect(left, up, LOGO, LOGO);
        context.font = font(700, 34);
        context.fillStyle = readableOn(sender.themeColor);
        context.textAlign = "center";
        context.textBaseline = "middle";
        context.fillText(centerInitial(sender.name), left + LOGO / 2, up + LOGO / 2);
      }
      context.restore();
    }
    senderLines.forEach((text, index) => line(text, LOGO + 20, y + (top - senderLines.length * 38) / 2 + 4 + index * 38, face, "--text-primary"));
    y += top + 26;

    // Whom it is about, and which days.
    line(view.title, 0, y, font(500, 20), "--text-secondary");
    y += 30;
    y += block(view.student, 0, y, font(700, 36), "--text-primary", INNER, 48) + 4;
    y += block(`${view.code} · ${view.dates}`, 0, y, font(400, 21), "--text-secondary", INNER, 30) + 14;
    rule(sender.themeColor, 4);
    y += 30;

    // Attendance.
    heading(attendance.title);
    if (attendance.headline) y += block(attendance.headline, 0, y - 4, font(400, 21), "--text-secondary", INNER, 30) + 6;
    if (attendance.empty) empty(attendance.empty);
    else {
      const names = INNER - COLUMN * 3 - 12;
      const middle = (index: number) => INNER - COLUMN * (2 - index) - COLUMN / 2;
      const small = font(500, 19);
      line(attendance.columns.name, 0, y, small, "--text-secondary");
      [attendance.columns.present, attendance.columns.late, attendance.columns.absent].forEach((name, index) => line(name, middle(index), y, small, "--text-secondary", "center"));
      y += 32;
      rule(token("--border"));
      y += 11;
      for (const row of attendance.rows) {
        const tall = block(row.name, 0, y, font(500, 21), "--text-primary", names, 29);
        const numbers = font(700, 22);
        line(row.present, middle(0), y, numbers, TONE.good, "center");
        line(row.late, middle(1), y, numbers, row.anyLate ? TONE.warn : TONE.muted, "center");
        line(row.absent, middle(2), y, numbers, row.anyAbsent ? TONE.bad : TONE.muted, "center");
        y += tall + 8;
        rule(token("--border-subtle"));
        y += 11;
      }
      if (attendance.total) {
        const { total } = attendance;
        const bold = font(700, 22);
        line(total.name, 0, y, bold, "--text-primary");
        [total.present, total.late, total.absent].forEach((value, index) => line(value, middle(index), y, bold, "--text-primary", "center"));
        y += 36;
      }
    }
    y += 24;

    // Notebook homework.
    heading(notebook.title);
    if (notebook.empty) empty(notebook.empty);
    else {
      const gap = 14;
      const width = (INNER - gap * (notebook.tiles.length - 1)) / notebook.tiles.length;
      notebook.tiles.forEach((tile, index) => {
        const at = index * (width + gap);
        if (pen) {
          context.strokeStyle = token("--border");
          context.lineWidth = 1.5;
          context.beginPath();
          context.roundRect(box(at, width), y, width, 84, 12);
          context.stroke();
        }
        line(tile.value, at + width / 2, y + 12, font(700, 30), TONE[tile.tone], "center");
        line(tile.name, at + width / 2, y + 50, font(400, 19), "--text-secondary", "center");
      });
      y += 90;
    }
    y += 26;

    // Exams, then online homework.
    for (const section of view.results) {
      heading(section.title);
      if (section.empty) empty(section.empty);
      section.rows.forEach((row, index) => {
        const said = font(row.tone === "plain" ? 700 : 500, row.tone === "plain" ? 26 : 21);
        context.font = said;
        const right = Math.max(110, context.measureText(row.result).width);
        const room = INNER - right - 28;
        const title = block(row.title, 0, y, font(500, 22), "--text-primary", room, 30);
        const detail = block(row.detail, 0, y + title, font(400, 19), "--text-secondary", room, 27);
        const tall = title + detail;
        const [first, second] = [34, row.more ? 25 : 0];
        const from = y + Math.max(0, (tall - first - second) / 2);
        line(row.result, INNER, from, said, TONE[row.tone], "end");
        if (row.more) line(row.more, INNER, from + first, font(400, 19), "--text-secondary", "end");
        y += Math.max(tall, first + second) + 8;
        if (index < section.rows.length - 1) rule(token("--border-subtle"));
        y += 11;
      });
      y += 18;
    }

    // What the sender typed for this report.
    const typed = comment.trim();
    if (typed) {
      const inside = INNER - 40;
      const lines = typed.split(/\r?\n/).flatMap((part) => (part.trim() ? wrapped(part, font(400, 22), inside) : [""]));
      const tall = 20 + 36 + lines.length * 33 + 16;
      if (pen) {
        context.fillStyle = token("--bg-subtle");
        context.beginPath();
        context.roundRect(PAD, y, INNER, tall, 14);
        context.fill();
      }
      line(view.comment, 20, y + 20, font(700, 23), "--text-primary");
      lines.forEach((text, index) => line(text, 20, y + 56 + index * 33, font(400, 22), "--text-primary"));
      y += tall + 28;
    }

    rule(token("--border-subtle"));
    y += 16;
    if (pen && mark) context.drawImage(mark, box(0, 30), y, 30, 30);
    line(view.credit, 40, y + 5, font(400, 18), "--text-secondary");
    return Math.ceil(y + 30 + PAD - 12);
  }
}
