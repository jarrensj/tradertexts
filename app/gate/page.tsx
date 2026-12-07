import type { Metadata } from "next";
import { Suspense } from "react";
import { isGateConfigured, safeReturnPath } from "@/lib/gate";
import { enterPassword } from "./actions";

export const metadata: Metadata = { title: "trader texts" };

export default function GatePage({ searchParams }: PageProps<"/gate">) {
  return (
    <main className="flex min-h-screen items-center justify-center">
      <Suspense>
        <GateForm searchParams={searchParams} />
      </Suspense>
    </main>
  );
}

async function GateForm({
  searchParams,
}: {
  searchParams: PageProps<"/gate">["searchParams"];
}) {
  const { error, from } = await searchParams;
  const returnTo = safeReturnPath(typeof from === "string" ? from : null);

  if (!isGateConfigured()) {
    return <p>The site is locked: SITE_PASSWORD isn&apos;t set.</p>;
  }

  return (
    <form action={enterPassword} className="flex flex-col gap-2">
      <h1>trader texts</h1>
      {error && <p role="alert">Wrong password.</p>}
      <input type="hidden" name="from" value={returnTo} />
      <input
        type="password"
        name="password"
        aria-label="Password"
        placeholder="password"
        autoFocus
        required
        className="border px-2 py-1"
      />
      <button type="submit" className="border px-2 py-1">
        Enter
      </button>
    </form>
  );
}
