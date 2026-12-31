import { reportServerError } from "@/lib/monitoring/server";

/**
 * A file sent in pieces, read only as fast as it is taken (GO4). One that stops
 * half-way is reported, and never looks finished to the page that asked.
 */
export function fileStream(file: AsyncGenerator<Uint8Array>, route: string): ReadableStream<Uint8Array> {
  return new ReadableStream<Uint8Array>(
    {
      async pull(controller) {
        try {
          const { done, value } = await file.next();
          if (done) controller.close();
          else controller.enqueue(value);
        } catch (error) {
          console.error(`[kayedu] a file stopped (${route}): ${error instanceof Error ? error.name : "unknown"}`);
          await reportServerError(error, { route, routeType: "route", method: "POST" });
          controller.error(error);
        }
      },
      async cancel() {
        await file.return(undefined);
      },
    },
    { highWaterMark: 0 },
  );
}
