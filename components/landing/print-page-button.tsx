"use client";

import { Printer } from "lucide-react";

import { Button } from "@/components/ui/button";

/** Prints the page it is on with the browser's own dialog (GO1). */
export function PrintPageButton({ label }: { label: string }) {
  return (
    <Button type="button" variant="outline" className="w-full sm:w-fit" onClick={() => window.print()}>
      <Printer className="size-4" aria-hidden />
      {label}
    </Button>
  );
}
