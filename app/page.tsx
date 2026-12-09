import Link from "next/link";

export default function Home() {
  return (
    <main className="flex flex-1 flex-col items-center justify-center gap-2">
      <h1>trader texts</h1>
      <nav className="flex gap-4">
        <Link href="/send">send a text</Link>
        <Link href="/inbox">inbox</Link>
      </nav>
    </main>
  );
}
