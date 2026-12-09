import type { Metadata } from "next";
import { SendForm } from "./send-form";

export const metadata: Metadata = { title: "send a text · trader texts" };

export default function SendPage() {
  return (
    <main className="flex flex-1 flex-col items-center justify-center gap-4">
      <h1>send a text</h1>
      <SendForm />
    </main>
  );
}
