/**
 * One signature line on a printed paper (AA7, T29; docs/04 §5): the label and
 * the name, over a rule that holds the person's stored signature — or nothing,
 * for a pen. The picture's link lives 10 minutes and is made for this page.
 */
export function SignatureLine({
  label,
  name,
  signatureUrl,
}: {
  label: string;
  name?: string | null;
  signatureUrl?: string | null;
}) {
  return (
    <div className="flex min-w-0 flex-col gap-1.5">
      <p className="text-sm break-words text-text-primary">
        <span className="text-text-secondary">{label}</span>
        {name ? <span className="font-medium"> {name}</span> : null}
      </p>
      <div className="flex h-14 items-end border-b border-text-primary pb-1">
        {signatureUrl ? (
          // eslint-disable-next-line @next/next/no-img-element -- a private object's 10-minute link, never optimised or cached
          <img
            src={signatureUrl}
            alt=""
            data-signature
            referrerPolicy="no-referrer"
            className="max-h-12 max-w-full object-contain object-bottom"
          />
        ) : null}
      </div>
    </div>
  );
}
