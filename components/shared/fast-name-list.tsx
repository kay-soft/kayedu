/**
 * The fast names of a session, to read (ADD8, D-ADD8-10): the teacher's session
 * page and the assistant's class page, where a roster is names too. No payment and
 * no action: those are the branch's, on its own page.
 */
export function FastNameList({ names }: { names: readonly string[] }) {
  return (
    <div className="@container">
      <ul data-fast-names className="grid gap-x-6 text-sm @md:grid-cols-2 @3xl:grid-cols-3">
        {names.map((name, index) => (
          // One name, in the script it was typed in; two people may have the same.
          <li key={index} dir="auto" className="min-w-0 border-b border-border-subtle py-2 text-start break-words text-text-primary">
            {name}
          </li>
        ))}
      </ul>
    </div>
  );
}
