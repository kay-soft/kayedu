/**
 * **The browser's Back asks before it drops what is typed (BUG9, D-BUG9-8).** A
 * link can be asked about before it moves; Back has already moved the address
 * when the page hears of it. So the address is put back, nothing is redrawn, and
 * the question is asked: "leave" then goes back for real.
 *
 * It listens in the capture phase, before Next's own listener, which would
 * redraw the page. The entry put back is the page's own, with the state Next
 * wrote on it, so Next treats it as its own.
 */
type GuardedWindow = Pick<Window, "addEventListener" | "removeEventListener"> & {
  history: Pick<History, "state" | "pushState" | "back">;
  location: Pick<Location, "pathname" | "search" | "hash">;
};

const pageOf = ({ location }: GuardedWindow) => location.pathname + location.search;

/** `ask` is given what to do when the person leaves anyway. Returns its own undo. */
export function guardBack(win: GuardedWindow, { typed, ask }: { typed: () => boolean; ask: (leave: () => void) => void }): () => void {
  let here = { state: win.history.state as unknown, page: pageOf(win), hash: win.location.hash };
  let leaving = false;
  /** Where the page is while it is being typed in: the entry to put back. */
  const remember = () => {
    here = { state: win.history.state, page: pageOf(win), hash: win.location.hash };
  };

  const onBack = (event: Event) => {
    // Another section of the same tab: nothing typed is lost.
    if (leaving || pageOf(win) === here.page || !typed()) {
      leaving = false;
      return;
    }
    event.stopImmediatePropagation();
    win.history.pushState(here.state, "", here.page + here.hash);
    ask(() => {
      leaving = true;
      win.history.back();
    });
  };

  win.addEventListener("popstate", onBack, true);
  win.addEventListener("focusin", remember, true);
  win.addEventListener("input", remember, true);
  return () => {
    win.removeEventListener("popstate", onBack, true);
    win.removeEventListener("focusin", remember, true);
    win.removeEventListener("input", remember, true);
  };
}
