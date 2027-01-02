"use client";

import { createContext, useCallback, useContext, useState, type ReactNode } from "react";

import { ContactDialog } from "@/components/student-contact/contact-dialog";
import type { ContactCard } from "@/lib/db/student-contact";
import type { ContactCardInput, ContactError, ContactPlaceInput, MarkContactedState, RemoveFromClassesState } from "@/lib/validation/student-contact";

/**
 * **The one Contact window (ADD3, D-ADD3-6).** Every place where staff see a
 * student has the same small button (`ContactButton`), and all of them open this
 * one window, which belongs to the area's layout and to no row: "Contacted"
 * takes a student off the Follow up list, so the row that asked may be gone
 * while the window still has something to say.
 *
 * A page sends no phone and no message. `load` — the area's own Server Action —
 * is asked when the button is pressed, checks the permission, and answers with
 * the numbers on that record and the ready texts. Nothing is kept afterwards.
 */
export type ContactAnswer = { card?: ContactCard; error?: ContactError };
export type ContactActions = {
  load: (input: ContactCardInput) => Promise<ContactAnswer>;
  /** Left out where contacts are not written down: a private workspace, or no permission. */
  mark?: (state: MarkContactedState, formData: FormData) => Promise<MarkContactedState>;
  /** UP2: takes them out of the classes ticked after a contact; asked only when `mark` answers with classes. */
  remove?: (state: RemoveFromClassesState, formData: FormData) => Promise<RemoveFromClassesState>;
  /** Where a number is added: a student's page (this path, then "/" and their id)… */
  studentsPath?: string;
  /** ADD7: …or one page of the teacher's own contacts. Neither: only somebody else can add one. */
  contactsPath?: string;
};
export type ContactRequest = {
  studentProfileId: string;
  name: string;
  /** Straight to "Contacted", without the numbers. */
  only?: "contacted";
  place: ContactPlaceInput;
};

const ContactContext = createContext<{ open: (request: ContactRequest) => void; canMark: boolean } | null>(null);

export function ContactWindowProvider({ children, ...actions }: ContactActions & { children: ReactNode }) {
  const [shown, setShown] = useState<(ContactRequest & { key: number }) | null>(null);
  const [open, setOpen] = useState(false);
  const show = useCallback((request: ContactRequest) => {
    setShown((last) => ({ ...request, key: (last?.key ?? 0) + 1 }));
    setOpen(false);
    // One frame later, so it enters like every dialog (Z16).
    requestAnimationFrame(() => setOpen(true));
  }, []);

  return (
    <ContactContext value={{ open: show, canMark: Boolean(actions.mark) }}>
      {children}
      {shown ? <ContactDialog key={shown.key} request={shown} actions={actions} open={open} onOpenChange={setOpen} /> : null}
    </ContactContext>
  );
}

/** Null outside an area that has the window (an assistant's pages): its buttons draw nothing. */
export function useContactWindow() {
  return useContext(ContactContext);
}
