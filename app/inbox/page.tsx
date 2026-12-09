import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { Suspense } from "react";
import { hasSiteAccess } from "@/lib/access";
import { listInboundTexts } from "@/lib/inbound-texts";
import { LocalTime } from "./local-time";

export const metadata: Metadata = { title: "inbox · trader texts" };

// TODO: Add Terms of Service and Privacy Policy pages before anyone outside
// the team texts this number: the app now stores senders' numbers and texts.
export default function InboxPage() {
  return (
    <main className="mx-auto flex w-full max-w-xl flex-1 flex-col gap-4 px-4 py-10">
      <h1>inbox</h1>
      <Suspense fallback={<p>Loading…</p>}>
        <InboundTexts />
      </Suspense>
    </main>
  );
}

async function InboundTexts() {
  // The proxy already gates this page; check again so a matcher change
  // can't expose people's texts.
  if (!(await hasSiteAccess())) redirect("/gate?from=/inbox");

  const texts = await listInboundTexts();
  if (texts.length === 0) return <p>No texts yet.</p>;

  return (
    <ul className="flex flex-col gap-3">
      {texts.map((text) => (
        <li key={text.id}>
          <p>
            {text.from_handle} · <LocalTime iso={text.sent_at} />
            {text.channel && ` · ${text.channel}`}
            {text.is_group && " · group"}
          </p>
          <p className="whitespace-pre-wrap">
            {text.body || (text.has_attachments ? "[attachment]" : "")}
            {text.body && text.has_attachments && " [attachment]"}
          </p>
        </li>
      ))}
    </ul>
  );
}
