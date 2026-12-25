import { inflateRawSync } from "node:zlib";

/**
 * Whether an uploaded .xlsx unpacks to at most `maxBytes` (UI1, D-UI1-10).
 *
 * An .xlsx is a zip, and 2 MB of zip can unpack to gigabytes, which would take
 * the server's memory with it. Excel's own files are far under the cap. The
 * entries are read from the zip's directory, as the parser will read them, and
 * unpacked with a hard limit, so a size the file claims is never believed.
 * Anything unusual (zip64, encryption, a directory that does not add up) is
 * refused: Excel writes none of it at this size.
 */
export function unpacksWithin(bytes: Uint8Array, maxBytes: number): boolean {
  const file = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const end = file.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]));
  if (end < 0 || end + 22 > file.length) return false;
  const count = file.readUInt16LE(end + 10);
  let at = file.readUInt32LE(end + 16);
  if (count === 0 || count === 0xffff || at === 0xffffffff) return false;

  let left = maxBytes;
  for (let index = 0; index < count; index += 1) {
    if (at + 46 > end || file.readUInt32LE(at) !== 0x02014b50) return false;
    const encrypted = (file.readUInt16LE(at + 8) & 1) === 1;
    const method = file.readUInt16LE(at + 10);
    const packed = file.readUInt32LE(at + 20);
    const header = file.readUInt32LE(at + 42);
    if (encrypted || packed === 0xffffffff || header + 30 > file.length) return false;
    if (file.readUInt32LE(header) !== 0x04034b50) return false;
    const start = header + 30 + file.readUInt16LE(header + 26) + file.readUInt16LE(header + 28);
    if (start + packed > file.length) return false;

    if (method === 0) {
      left -= packed;
    } else if (method === 8) {
      if (left <= 0) return false;
      try {
        left -= inflateRawSync(file.subarray(start, start + packed), { maxOutputLength: left }).length;
      } catch {
        return false; // over the cap, or not a real deflate stream
      }
    } else {
      return false;
    }
    if (left < 0) return false;
    at += 46 + file.readUInt16LE(at + 28) + file.readUInt16LE(at + 30) + file.readUInt16LE(at + 32);
  }
  return at <= end;
}
