"use client";

/** A timestamp in the viewer's own time zone. */
export function LocalTime({ iso }: { iso: string }) {
  return (
    // The server renders its own time zone; the browser corrects it.
    <time dateTime={iso} suppressHydrationWarning>
      {new Date(iso).toLocaleString(undefined, {
        dateStyle: "medium",
        timeStyle: "short",
      })}
    </time>
  );
}
