/**
 * The ids of the search fields another component finds: the new-student form
 * reads what they hold (BUG3, note 7) and the keyboard comes back to them when
 * a list empties (note 8). A plain module, because a constant exported from a
 * client component is not a string on the server.
 */
export const STUDENTS_SEARCH_INPUT_ID = "students-search";
export const ROSTER_SEARCH_INPUT_ID = "class-roster-search";
export const ADD_ATTENDEE_INPUT_ID = "add-attendee-search";
export const BLOCK_SEARCH_INPUT_ID = "teacher-block-search";
