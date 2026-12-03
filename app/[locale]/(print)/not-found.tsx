import { PublicHeader } from "@/components/shared/public-header";
import { RecordNotFound } from "@/components/shared/record-not-found";
import { ROUTES } from "@/lib/routes";

/**
 * A missing record under a print route. A print sheet has no shell, so (Y23) the
 * KayEdu logo sits on top, as on the other pages outside a shell (docs/04 §12).
 */
export default function NotFound() {
  return (
    <>
      <PublicHeader />
      <RecordNotFound homeHref={ROUTES.centerDashboard} />
    </>
  );
}
