import Link from "next/link";
import { FileText, Mic, Search, Sparkles } from "lucide-react";
import { PageHeader } from "@/components/shell/PageHeader";
import { Card, EmptyState } from "@/components/ui";

const START = [
  { href: "/new?start=script", title: "Paste a script", line: "Turn your words into a voiceover and video.", icon: FileText },
  { href: "/new?start=voiceover", title: "Upload a voiceover", line: "Start from a voice file you already have.", icon: Mic },
  { href: "/new?start=research", title: "Research a topic", line: "Find what works, then write the script.", icon: Search },
];

export default function HomePage() {
  return (
    <div>
      <PageHeader title="Home" line="Your videos and the quickest ways to start a new one." />

      <Card className="mb-8 flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex items-start gap-3">
          <Sparkles className="mt-1 h-5 w-5 shrink-0 text-accent" aria-hidden />
          <div>
            <h2 className="font-heading text-xl">Make a video</h2>
            <p className="text-sm text-zinc-500 dark:text-zinc-400">
              Each video follows the same 13 steps, from script to a scheduled upload.
            </p>
          </div>
        </div>
        <Link
          href="/new"
          className="inline-flex min-h-11 items-center justify-center rounded-lg bg-indigo-600 px-4 text-sm font-medium text-white hover:bg-indigo-500"
        >
          New video
        </Link>
      </Card>

      <h2 className="mb-3 font-heading text-xl">Start creating</h2>
      <div className="mb-8 grid gap-4 sm:grid-cols-3">
        {START.map(({ href, title, line, icon: Icon }) => (
          <Link key={title} href={href} className="group">
            <Card className="h-full transition-colors group-hover:border-indigo-500">
              <Icon className="mb-3 h-6 w-6 text-indigo-600 dark:text-indigo-400" aria-hidden />
              <h3 className="font-heading text-lg">{title}</h3>
              <p className="mt-1 text-sm text-zinc-500 dark:text-zinc-400">{line}</p>
            </Card>
          </Link>
        ))}
      </div>

      <h2 className="mb-3 font-heading text-xl">Your projects</h2>
      <EmptyState text="No videos yet. Start with one of the cards above." />
    </div>
  );
}
