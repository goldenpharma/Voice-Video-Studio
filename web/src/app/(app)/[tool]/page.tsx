import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Hourglass } from "lucide-react";
import { COMING_LATER } from "@/components/shell/nav";
import { PageHeader } from "@/components/shell/PageHeader";
import { Card } from "@/components/ui";

export async function generateMetadata({ params }: { params: Promise<{ tool: string }> }): Promise<Metadata> {
  const { tool } = await params;
  return { title: COMING_LATER[tool]?.title ?? "Not found" };
}

/** Shared page for menu items whose phase has not been built yet. */
export default async function ComingLaterPage({ params }: { params: Promise<{ tool: string }> }) {
  const { tool } = await params;
  const info = COMING_LATER[tool];
  if (!info) notFound();
  return (
    <div>
      <PageHeader title={info.title} line={info.line} />
      <Card className="flex flex-col items-start gap-3">
        <Hourglass className="h-6 w-6 text-amber-500" aria-hidden />
        <h2 className="font-heading text-xl">This tool arrives in a later phase</h2>
        <p className="text-sm text-zinc-500 dark:text-zinc-400">Coming in Phase {info.phase}.</p>
        <Link
          href="/"
          className="inline-flex min-h-11 items-center justify-center rounded-lg bg-indigo-600 px-4 text-sm font-medium text-white hover:bg-indigo-500"
        >
          Go Home
        </Link>
      </Card>
    </div>
  );
}
