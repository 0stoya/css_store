"use client";
import Link from "@/components/store-link";
export default function DelegatedShopError({ reset }: { error: Error & { digest?: string }; reset: () => void }) {
  return <main className="shell stack">
    <h1>Delegated shopping is unavailable</h1>
    <p>Retry shopping or end this session.</p>
    <Link className="button secondary" href="/delegated?error=shopping">Session recovery</Link>
    <button type="button" className="button" onClick={reset}>Try again</button>
  </main>;
}
