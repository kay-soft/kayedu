import { workspaceDotClass } from "@/lib/workspace-colors";
import { cn } from "@/lib/utils";

/**
 * A PERSONAL workspace's colour as a small dot (AA10, T32, D-AA10-1; docs/04
 * §2 "Workspace colours") — beside the workspace's name wherever a session or
 * class names it. Decorative: the name next to it is what says which
 * workspace, so the dot is hidden from assistive technology (never colour
 * alone). A workspace with no colour yet shows a neutral dot.
 */
export function WorkspaceDot({ color, className }: { color: string | null | undefined; className?: string }) {
  return <span aria-hidden className={cn("inline-block size-2.5 shrink-0 rounded-full", workspaceDotClass(color), className)} />;
}
