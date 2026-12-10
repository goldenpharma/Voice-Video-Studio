import type { Metadata } from "next";
import Link from "next/link";
import { requireMember } from "@/lib/auth";
import { OwnerOnly } from "@/components/shell/OwnerOnly";
import { PageHeader } from "@/components/shell/PageHeader";
import { ErrorState } from "@/components/ui";
import { listStyles } from "@/lib/ai";
import { StylesList } from "./StylesList";

export const metadata: Metadata = { title: "Styles" };
export const dynamic = "force-dynamic";

/** Settings → Styles (owner only): the 11 house styles for AI pictures and clips — wording, On/Off, reset. */
export default async function StylesPage() {
  const member = await requireMember();
  if (member.role !== "owner") return <OwnerOnly />;
  let body: React.ReactNode;
  try {
    const styles = await listStyles();
    body = <StylesList styles={styles} />;
  } catch {
    body = <ErrorState reason="Could not load the styles." fix="Check the database settings on the server, then reload the page." />;
  }
  return (
    <div>
      <PageHeader title="Styles" line="The painting styles for AI pictures and clips. The wording is added before every prompt." />
      <p className="mb-4 text-sm">
        <Link href="/settings?tab=about" className="inline-flex min-h-11 items-center text-indigo-600 underline dark:text-indigo-400">
          Back to Settings
        </Link>
      </p>
      {body}
    </div>
  );
}
