import Link from "next/link";
import { Spark } from "@/components/brand/Wordmark";
import { Card } from "@/components/ui";

export default function NotFound() {
  return (
    <main className="flex min-h-dvh items-center justify-center px-4">
      <Card className="w-full max-w-[400px] p-6 text-center">
        <Spark className="mx-auto h-8 w-8" />
        <h1 className="mt-3 font-heading text-2xl">That page is not here.</h1>
        <p className="mt-1 text-sm text-zinc-500 dark:text-zinc-400">The link may be old or mistyped.</p>
        <Link
          href="/"
          className="mt-5 inline-flex min-h-11 items-center justify-center rounded-lg bg-indigo-600 px-4 text-sm font-medium text-white hover:bg-indigo-500"
        >
          Go Home
        </Link>
      </Card>
    </main>
  );
}
