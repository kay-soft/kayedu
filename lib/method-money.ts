import { catalogNameKey } from "./catalog.ts";

/**
 * **Money by payment method (BUG1, D-BUG1-6)** — one branch's money in and out
 * over a period, per method. Pure: Analytics feeds it grouped sums
 * (`moneyByMethod`, lib/db/analytics.ts), the roll-up several branches' books,
 * and the Owner's export the rows it writes, so the three agree by construction
 * and `check:export` compares them.
 *
 * A method is the **name frozen on the row** (compared by the catalogue's one
 * name key), never the branch's list today: a method renamed since keeps what
 * was recorded under its old name there. A row with no method is money that went
 * out before BUG1 asked. It is its own line, "Not recorded", always last, and it
 * is never put under a method by guess.
 */
export const METHOD_FLOWS = ["sessions", "workbooks", "teachers", "refunds", "expenses"] as const;
export type MethodFlow = (typeof METHOD_FLOWS)[number];
export const METHOD_FLOWS_IN: readonly MethodFlow[] = ["sessions", "workbooks"];
export const METHOD_FLOWS_OUT: readonly MethodFlow[] = ["teachers", "refunds", "expenses"];

/** Piastres. `in` and `out` are the sums of their flows, `left` is `in` − `out`. */
export type MethodFigures = Record<MethodFlow, number> & { in: number; out: number; left: number };
/** `label` null = "Not recorded". */
export type MethodMoneyRow = MethodFigures & { label: string | null };
export type MethodMoney = { rows: MethodMoneyRow[]; total: MethodFigures };

export type MethodMoneyEntry = { flow: MethodFlow; label: string | null; amount: number };

function figures(flows: Record<MethodFlow, number>): MethodFigures {
  const sum = (list: readonly MethodFlow[]) => list.reduce((total, flow) => total + flows[flow], 0);
  const moneyIn = sum(METHOD_FLOWS_IN);
  const moneyOut = sum(METHOD_FLOWS_OUT);
  return { ...flows, in: moneyIn, out: moneyOut, left: moneyIn - moneyOut };
}

const nothing = (): Record<MethodFlow, number> => ({ sessions: 0, workbooks: 0, teachers: 0, refunds: 0, expenses: 0 });

/** Adds entries up as they come; `result()` may be asked at any time. */
export class MethodMoneyBook {
  private readonly lines = new Map<string, { label: string | null; flows: Record<MethodFlow, number> }>();

  add({ flow, label, amount }: MethodMoneyEntry): void {
    if (amount === 0) return;
    const key = label === null ? "" : `m:${catalogNameKey(label)}`;
    let line = this.lines.get(key);
    if (!line) this.lines.set(key, (line = { label, flows: nothing() }));
    const next = line.flows[flow] + amount;
    if (!Number.isSafeInteger(next)) throw new RangeError("Money by method is beyond exact integers.");
    line.flows[flow] = next;
  }

  addAll(money: MethodMoney): void {
    for (const row of money.rows) {
      for (const flow of METHOD_FLOWS) this.add({ flow, label: row.label, amount: row[flow] });
    }
  }

  /** The most money in first, then the most out; "Not recorded" last. */
  result(): MethodMoney {
    const rows = [...this.lines.values()]
      .map(({ label, flows }) => ({ label, ...figures(flows) }))
      .sort(
        (a, b) =>
          Number(a.label === null) - Number(b.label === null) ||
          b.in - a.in ||
          b.out - a.out ||
          (a.label ?? "").localeCompare(b.label ?? ""),
      );
    const total = nothing();
    for (const row of rows) for (const flow of METHOD_FLOWS) total[flow] += row[flow];
    return { rows, total: figures(total) };
  }
}
