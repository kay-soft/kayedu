/**
 * Y18 (D-Y18): "Remind me later" on the year-end dialog. It writes nothing to
 * the database — only this cookie, holding the current sign-in's
 * `session_id` (the access token's, stable for the life of a session, Y2).
 * The student shell skips the dialog while the cookie matches the session it
 * is rendering, so the next sign-in (a new `session_id`) asks again. A
 * session-lifetime, httpOnly cookie; a preference, not a security control.
 */
export const YEAR_PROMPT_LATER_COOKIE = "kayedu_year_prompt_later";

/** What the cookie holds when the token carries no `session_id` (never on a real sign-in). */
export const YEAR_PROMPT_NO_SESSION = "no-session";
