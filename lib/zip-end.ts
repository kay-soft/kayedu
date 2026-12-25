/**
 * Did the whole file arrive (GO4)? An .xlsx is a ZIP, and a ZIP ends with a
 * 22-byte record that is written last: a download cut half-way has none.
 */
const END_RECORD_BYTES = 22;

export async function isWholeZip(file: Blob): Promise<boolean> {
  if (file.size < END_RECORD_BYTES) return false;
  const end = new DataView(await file.slice(file.size - END_RECORD_BYTES).arrayBuffer());
  return end.getUint32(0, false) === 0x504b0506;
}
