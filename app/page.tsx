import Link from "next/link";

export default function Home() {
  return (
    <main className="flex min-h-screen flex-col items-center justify-center gap-2">
      <h1>trader texts</h1>
      <nav>
        <Link href="/send">send a text</Link>
      </nav>
    </main>
  );
}
