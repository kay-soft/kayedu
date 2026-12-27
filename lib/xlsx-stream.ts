import { createDeflateRaw, crc32 } from "node:zlib";

/**
 * An .xlsx written **a piece at a time** (GO4, D-GO4-5), for the owner's data
 * export. `exceljs` keeps most of a file in memory until it is finished (100,000
 * rows held about 190 MB), so it reads our templates and writes the small ones,
 * and this writes the one file that grows with a branch.
 *
 * - **Memory stays small.** `xlsxStream` is an async generator: it asks for the
 *   next page of rows only when the reader has taken what came before.
 * - **No cell can run.** There is no way to write a formula: every text is an
 *   inline string, in a style that says "text, exactly as typed" (`quotePrefix`).
 *   A text that starts like a formula also gets a leading apostrophe
 *   (`safeCellText`), so it stays text if the file is saved as CSV.
 *
 * Money arrives in piastres and is shown in EGP. No imports but `node:zlib`, so
 * the gates run it as it is.
 */

export type XlsxCell =
  | null
  | { kind: "text"; value: string }
  | { kind: "number"; value: number }
  /** Integer piastres, shown as EGP with two decimals. */
  | { kind: "money"; piastres: number }
  /** A calendar day, held as UTC midnight. */
  | { kind: "day"; value: Date }
  /** A wall-clock moment, already moved to the branch's time and held as UTC. */
  | { kind: "moment"; value: Date };

export type XlsxSheet = {
  name: string;
  headers: readonly string[];
  /** Rows, in pages. Each page is asked for only when the last one is written. */
  pages: AsyncIterable<readonly (readonly XlsxCell[])[]>;
};

export const XLSX_CONTENT_TYPE = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";

/** Excel's own limit, the header row included. */
export const XLSX_MAX_ROWS = 1_048_576;
/** Excel's own limit for one cell. */
const MAX_CELL_CHARS = 32_767;

// ── Cells ───────────────────────────────────────────────────────────────────

/** Tab, new line and carriage return are the only control characters XML allows. */
function withoutControls(text: string): string {
  let out = "";
  for (const char of text) {
    const code = char.codePointAt(0) as number;
    const allowed = code === 9 || code === 10 || code === 13 || (code >= 32 && code !== 0xfffe && code !== 0xffff);
    if (allowed && !(code >= 0xd800 && code <= 0xdfff)) out += char;
  }
  return out;
}

/** A stored phone (`+201012345678`): a plus and digits, which no program can run as more than a number. */
const PLAIN_NUMBER = /^\+\d+$/;

/** What a spreadsheet would read as a formula, now or after a trip through CSV, gets a leading apostrophe. */
export function safeCellText(value: string): string {
  const text = withoutControls(value).slice(0, MAX_CELL_CHARS - 1);
  if (PLAIN_NUMBER.test(text)) return text;
  return /^\s*[=+\-@]/.test(text) || /^[\t\r\n]/.test(text) ? `'${text}` : text;
}

function xml(text: string): string {
  return text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

/** Excel's day number (day 0 is 30 December 1899). */
function excelDay(value: Date): number {
  return value.getTime() / 86_400_000 + 25_569;
}

/** Styles, by their place in `STYLES_XML`'s `cellXfs`. */
const STYLE = { header: 1, text: 2, money: 3, day: 4, moment: 5 } as const;

function columnName(index: number): string {
  let name = "";
  for (let n = index + 1; n > 0; n = Math.floor((n - 1) / 26)) name = String.fromCharCode(65 + ((n - 1) % 26)) + name;
  return name;
}

function textCell(ref: string, style: number, value: string): string {
  return `<c r="${ref}" s="${style}" t="inlineStr"><is><t xml:space="preserve">${xml(value)}</t></is></c>`;
}

function cellXml(ref: string, cell: XlsxCell): string {
  if (cell === null) return "";
  const number = (style: number | null, value: number) => {
    if (!Number.isFinite(value)) throw new RangeError("A spreadsheet number must be finite.");
    return `<c r="${ref}"${style === null ? "" : ` s="${style}"`}><v>${value}</v></c>`;
  };
  switch (cell.kind) {
    case "text":
      return cell.value === "" ? "" : textCell(ref, STYLE.text, safeCellText(cell.value));
    case "number":
      return number(null, cell.value);
    case "money":
      if (!Number.isSafeInteger(cell.piastres)) throw new RangeError("Money must be whole piastres.");
      return number(STYLE.money, cell.piastres / 100);
    case "day":
      return number(STYLE.day, excelDay(cell.value));
    case "moment":
      return number(STYLE.moment, excelDay(cell.value));
  }
}

function rowXml(row: number, cells: readonly XlsxCell[]): string {
  return `<row r="${row}">${cells.map((cell, index) => cellXml(`${columnName(index)}${row}`, cell)).join("")}</row>`;
}

// ── The parts of the file ───────────────────────────────────────────────────

const XML_HEAD = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';
const MAIN_NS = "http://schemas.openxmlformats.org/spreadsheetml/2006/main";
const REL_NS = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
const PACKAGE_REL_NS = "http://schemas.openxmlformats.org/package/2006/relationships";
const TYPE_BASE = "application/vnd.openxmlformats-officedocument.spreadsheetml";

const STYLES_XML =
  `${XML_HEAD}<styleSheet xmlns="${MAIN_NS}">` +
  '<numFmts count="3"><numFmt numFmtId="164" formatCode="#,##0.00"/><numFmt numFmtId="165" formatCode="yyyy\\-mm\\-dd"/><numFmt numFmtId="166" formatCode="yyyy\\-mm\\-dd\\ hh:mm"/></numFmts>' +
  '<fonts count="2"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><name val="Calibri"/></font></fonts>' +
  '<fills count="2"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill></fills>' +
  '<borders count="1"><border/></borders>' +
  '<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>' +
  '<cellXfs count="6">' +
  '<xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>' +
  '<xf numFmtId="49" fontId="1" fillId="0" borderId="0" xfId="0" quotePrefix="1" applyNumberFormat="1" applyFont="1"/>' +
  '<xf numFmtId="49" fontId="0" fillId="0" borderId="0" xfId="0" quotePrefix="1" applyNumberFormat="1"/>' +
  '<xf numFmtId="164" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/>' +
  '<xf numFmtId="165" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/>' +
  '<xf numFmtId="166" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/>' +
  "</cellXfs></styleSheet>";

const ROOT_RELS_XML =
  `${XML_HEAD}<Relationships xmlns="${PACKAGE_REL_NS}">` +
  `<Relationship Id="rId1" Type="${REL_NS}/officeDocument" Target="xl/workbook.xml"/></Relationships>`;

function contentTypesXml(sheets: number): string {
  const parts = Array.from({ length: sheets }, (_, i) => `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="${TYPE_BASE}.worksheet+xml"/>`);
  return (
    `${XML_HEAD}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">` +
    '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/>' +
    `<Override PartName="/xl/workbook.xml" ContentType="${TYPE_BASE}.sheet.main+xml"/><Override PartName="/xl/styles.xml" ContentType="${TYPE_BASE}.styles+xml"/>${parts.join("")}</Types>`
  );
}

function workbookXml(names: readonly string[]): string {
  const sheets = names.map((name, i) => `<sheet name="${xml(name)}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`);
  return `${XML_HEAD}<workbook xmlns="${MAIN_NS}" xmlns:r="${REL_NS}"><sheets>${sheets.join("")}</sheets></workbook>`;
}

function workbookRelsXml(sheets: number): string {
  const rels = Array.from({ length: sheets }, (_, i) => `<Relationship Id="rId${i + 1}" Type="${REL_NS}/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`);
  return `${XML_HEAD}<Relationships xmlns="${PACKAGE_REL_NS}">${rels.join("")}<Relationship Id="rId${sheets + 1}" Type="${REL_NS}/styles" Target="styles.xml"/></Relationships>`;
}

/** Excel refuses a sheet name over 31 characters, or with one of `[]:*?/\`. */
function sheetName(name: string, part: number): string {
  const suffix = part > 1 ? ` (${part})` : "";
  return `${name.replace(/[[\]:*?/\\']/g, " ").slice(0, 31 - suffix.length)}${suffix}`;
}

function sheetHead(headers: readonly string[], rightToLeft: boolean): string {
  const cells = headers.map((header, index) => textCell(`${columnName(index)}1`, STYLE.header, safeCellText(header)));
  return (
    `${XML_HEAD}<worksheet xmlns="${MAIN_NS}"><sheetViews><sheetView workbookViewId="0"${rightToLeft ? ' rightToLeft="1"' : ""}>` +
    '<pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews>' +
    `<cols><col min="1" max="${Math.max(headers.length, 1)}" width="20" customWidth="1"/></cols><sheetData><row r="1">${cells.join("")}</row>`
  );
}

// ── The zip around them ─────────────────────────────────────────────────────

type ZipEntry = { name: Buffer; crc: number; packed: number; size: number; offset: number };
/** A ZIP without its 64-bit extension stops here; an export this large is refused, never cut short. */
const ZIP_LIMIT = 0xffff_ffff;
/** Sizes follow the data (bit 3), names are UTF-8 (bit 11). */
const ZIP_FLAGS = 0x0808;
/** 1 January 1980: the file says nothing about when a part was written. */
const ZIP_DATE = 0x0021;

class ZipWriter {
  private offset = 0;
  private readonly entries: ZipEntry[] = [];

  private count(chunk: Buffer): Buffer {
    this.offset += chunk.length;
    if (this.offset > ZIP_LIMIT) throw new RangeError("The export is over 4 GB.");
    return chunk;
  }

  async *entry(name: string, content: AsyncIterable<string>): AsyncGenerator<Buffer> {
    const entry: ZipEntry = { name: Buffer.from(name, "utf8"), crc: 0, packed: 0, size: 0, offset: this.offset };
    const head = Buffer.alloc(30);
    head.writeUInt32LE(0x04034b50, 0);
    head.writeUInt16LE(20, 4);
    head.writeUInt16LE(ZIP_FLAGS, 6);
    head.writeUInt16LE(8, 8);
    head.writeUInt16LE(ZIP_DATE, 12);
    head.writeUInt16LE(entry.name.length, 26);
    yield this.count(Buffer.concat([head, entry.name]));

    const deflate = createDeflateRaw();
    // `write` waits for the compressor, and the loop below for the reader: at
    // most one page of rows is in memory.
    const feed = (async () => {
      for await (const text of content) {
        const chunk = Buffer.from(text, "utf8");
        entry.crc = crc32(chunk, entry.crc);
        entry.size += chunk.length;
        await new Promise<void>((resolve, reject) => deflate.write(chunk, (error) => (error ? reject(error) : resolve())));
      }
      deflate.end();
    })();
    feed.catch((error) => deflate.destroy(error instanceof Error ? error : new Error("export page failed")));
    try {
      for await (const chunk of deflate as AsyncIterable<Buffer>) {
        entry.packed += chunk.length;
        yield this.count(chunk);
      }
      await feed;
    } finally {
      deflate.destroy();
    }

    if (entry.size > ZIP_LIMIT) throw new RangeError("One sheet is over 4 GB.");
    const tail = Buffer.alloc(16);
    tail.writeUInt32LE(0x08074b50, 0);
    tail.writeUInt32LE(entry.crc, 4);
    tail.writeUInt32LE(entry.packed, 8);
    tail.writeUInt32LE(entry.size, 12);
    this.entries.push(entry);
    yield this.count(tail);
  }

  /** The list of entries that closes the file. */
  *end(): Generator<Buffer> {
    const start = this.offset;
    for (const entry of this.entries) {
      const record = Buffer.alloc(46);
      record.writeUInt32LE(0x02014b50, 0);
      record.writeUInt16LE(20, 4);
      record.writeUInt16LE(20, 6);
      record.writeUInt16LE(ZIP_FLAGS, 8);
      record.writeUInt16LE(8, 10);
      record.writeUInt16LE(ZIP_DATE, 14);
      record.writeUInt32LE(entry.crc, 16);
      record.writeUInt32LE(entry.packed, 20);
      record.writeUInt32LE(entry.size, 24);
      record.writeUInt16LE(entry.name.length, 28);
      record.writeUInt32LE(entry.offset, 42);
      yield this.count(Buffer.concat([record, entry.name]));
    }
    const close = Buffer.alloc(22);
    close.writeUInt32LE(0x06054b50, 0);
    close.writeUInt16LE(this.entries.length, 8);
    close.writeUInt16LE(this.entries.length, 10);
    close.writeUInt32LE(this.offset - start, 12);
    close.writeUInt32LE(start, 16);
    yield this.count(close);
  }
}

async function* once(text: string): AsyncGenerator<string> {
  yield text;
}

/**
 * The whole file, in chunks. A sheet longer than Excel allows goes on in
 * "Name (2)". Throws if a page does — the caller must then break the download,
 * never end it as if it were whole.
 */
export async function* xlsxStream(
  sheets: AsyncIterable<XlsxSheet> | Iterable<XlsxSheet>,
  options: { rightToLeft: boolean; maxRows?: number },
): AsyncGenerator<Buffer> {
  const maxRows = options.maxRows ?? XLSX_MAX_ROWS;
  const zip = new ZipWriter();
  const names: string[] = [];

  for await (const sheet of sheets) {
    const pages = sheet.pages[Symbol.asyncIterator]();
    let waiting: readonly (readonly XlsxCell[])[] = [];
    let finished = false;
    const more = async (): Promise<boolean> => {
      while (waiting.length === 0 && !finished) {
        const next = await pages.next();
        if (next.done) finished = true;
        else waiting = next.value;
      }
      return waiting.length > 0;
    };
    try {
      let part = 1;
      do {
        names.push(sheetName(sheet.name, part));
        const body = async function* (): AsyncGenerator<string> {
          yield sheetHead(sheet.headers, options.rightToLeft);
          let row = 2;
          while (row <= maxRows && (await more())) {
            const take = waiting.slice(0, maxRows - row + 1);
            waiting = waiting.slice(take.length);
            yield take.map((cells, index) => rowXml(row + index, cells)).join("");
            row += take.length;
          }
          yield "</sheetData></worksheet>";
        };
        yield* zip.entry(`xl/worksheets/sheet${names.length}.xml`, body());
        part += 1;
      } while (await more());
    } finally {
      await pages.return?.();
    }
  }

  yield* zip.entry("xl/styles.xml", once(STYLES_XML));
  yield* zip.entry("xl/workbook.xml", once(workbookXml(names)));
  yield* zip.entry("xl/_rels/workbook.xml.rels", once(workbookRelsXml(names.length)));
  yield* zip.entry("_rels/.rels", once(ROOT_RELS_XML));
  yield* zip.entry("[Content_Types].xml", once(contentTypesXml(names.length)));
  yield* zip.end();
}
