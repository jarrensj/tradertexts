import type { Metadata } from "next";
import { Suspense } from "react";
import { gateConfigError, safeReturnPath } from "@/lib/gate";
import { GateForm } from "./gate-form";

export const metadata: Metadata = { title: "TraderTexts" };

export default function GatePage({ searchParams }: PageProps<"/gate">) {
  return (
    <main className="flex flex-1 items-center justify-center">
      <Suspense>
        <Gate searchParams={searchParams} />
      </Suspense>
    </main>
  );
}

async function Gate({
  searchParams,
}: {
  searchParams: PageProps<"/gate">["searchParams"];
}) {
  const { from } = await searchParams;
  const returnTo = safeReturnPath(typeof from === "string" ? from : null);

  const configError = gateConfigError();
  if (configError) {
    console.error(`The site gate can't unlock: ${configError}.`);
    return <p>The site is locked: {configError}.</p>;
  }

  return <GateForm from={returnTo} />;
}
