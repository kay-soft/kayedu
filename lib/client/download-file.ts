import { isWholeZip } from "@/lib/zip-end";

/**
 * Asks our server for an Excel file and saves it **only when all of it arrived**: a
 * copy that stopped half-way is never kept (GO4). Answers with the server's own error
 * key, "incomplete" when the file broke off, or null when it is saved.
 */
export async function downloadExcel(url: string, body: Record<string, unknown>, fallbackName: string): Promise<string | null> {
  try {
    const response = await fetch(url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
    if (!response.ok) {
      const answer = (await response.json().catch(() => ({}))) as { error?: string };
      return answer.error ?? "failed";
    }
    const file = await response.blob();
    if (!(await isWholeZip(file))) return "incomplete";
    const href = URL.createObjectURL(file);
    const link = document.createElement("a");
    link.href = href;
    link.download = /filename="([^"]+)"/.exec(response.headers.get("content-disposition") ?? "")?.[1] ?? fallbackName;
    document.body.append(link);
    link.click();
    link.remove();
    window.setTimeout(() => URL.revokeObjectURL(href), 60_000);
    return null;
  } catch {
    return "incomplete";
  }
}
