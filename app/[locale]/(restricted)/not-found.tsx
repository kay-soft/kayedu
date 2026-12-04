import { RecordNotFound } from "@/components/shared/record-not-found";
import { ROUTES } from "@/lib/routes";

/** A missing page under the restricted frame (Y19) — back to sign-in (docs/04 §12). */
export default function NotFound() {
  return <RecordNotFound homeHref={ROUTES.login} />;
}
