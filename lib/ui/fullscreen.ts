/**
 * Who has the full-screen button (UP1, D-UP1-5; docs/04 §5): the center's staff
 * and teachers, who keep the app open at a desk all day. Not an assistant, a
 * student, a parent, a guest or KayEdu's admin, in support mode either.
 * Pure: the shells ask it, and `check:account` runs it.
 */
const STAFF_AND_TEACHERS: ReadonlySet<string> = new Set(["OWNER", "MANAGER", "RECEPTIONIST", "ACCOUNTANT", "TEACHER"]);

/** Inside an experience: by the role the shell itself resolved. */
export function hasFullscreenButton(roleKey: string): boolean {
  return STAFF_AND_TEACHERS.has(roleKey);
}

/** On the hub, where no role is current: by what the person has. */
export function hasFullscreenButtonOnHub(kinds: readonly string[]): boolean {
  return !kinds.includes("admin") && kinds.some((kind) => kind === "staff" || kind === "rollup" || kind === "teacher");
}
