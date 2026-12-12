/**
 * Column widths shared by the list header and every row (docs/04 §14.6). The
 * fixed columns are narrow enough that the name and teacher keep their room
 * at 768, where the old widths had squeezed them to nothing; the room joins
 * as its own column from `lg` and sits under the teacher before that.
 *
 * Z17 (D-Z17): its own plain module. It lived in `session-row.tsx`, a "use
 * client" module — a server page that imports a value from a client module gets
 * a client reference, not the object: every heading's width class was
 * `undefined`, so the Sessions list's headings sat bunched at the start, out
 * of line with their columns. Read by the server page (the headings) and the
 * client row (the cells).
 */
export const SESSION_COLUMNS = {
  when: "md:w-36 md:shrink-0 lg:w-44",
  name: "md:min-w-0 md:flex-[2]",
  teacher: "md:min-w-0 md:flex-1",
  room: "lg:min-w-0 lg:flex-1",
  marked: "md:w-20 md:shrink-0 md:text-end",
  price: "md:w-24 md:shrink-0 md:text-end",
  status: "md:w-28 md:shrink-0",
} as const;
