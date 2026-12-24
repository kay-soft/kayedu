/**
 * Column widths shared by the list header and every row (docs/04 §14.6). They
 * apply only where the list is drawn as a table (`tbl:` — UI1, docs/04 §19.3);
 * a narrower list draws cards.
 *
 * Z17 (D-Z17): its own plain module. It lived in `session-row.tsx`, a "use
 * client" module — a server page that imports a value from a client module gets
 * a client reference, not the object: every heading's width class was
 * `undefined`, so the Sessions list's headings sat bunched at the start, out
 * of line with their columns. Read by the server page (the headings) and the
 * client row (the cells).
 */
export const SESSION_COLUMNS = {
  when: "tbl:w-36 tbl:shrink-0",
  name: "tbl:min-w-0 tbl:flex-[2]",
  teacher: "tbl:min-w-0 tbl:flex-1",
  room: "tbl:min-w-0 tbl:flex-1",
  marked: "tbl:w-20 tbl:shrink-0 tbl:text-end",
  price: "tbl:w-24 tbl:shrink-0 tbl:text-end",
  status: "tbl:w-28 tbl:shrink-0",
} as const;
