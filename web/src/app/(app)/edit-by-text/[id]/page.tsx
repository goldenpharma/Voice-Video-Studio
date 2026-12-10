import type { Metadata } from "next";
import Link from "next/link";
import { requireMember } from "@/lib/auth";
import { editorData } from "@/lib/text-edits";
import { workerConnected } from "@/lib/worker-config";
import { Card } from "@/components/ui";
import { RetryError } from "@/components/projects/RetryError";
import { TextEditor } from "@/components/text-edit/TextEditor";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Edit by text" };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/** Phase 13 — cut a recording by editing its words. Every member; phones read and play only. */
export default async function TextEditPage({ params }: { params: Promise<{ id: string }> }) {
  const me = await requireMember();
  const { id } = await params;
  if (!UUID.test(id)) return <Missing />;
  let data: Awaited<ReturnType<typeof editorData>>;
  let workerOn = false;
  try {
    [data, workerOn] = await Promise.all([editorData(me, id), workerConnected()]);
  } catch {
    return <RetryError reason="Could not load this edit." fix="Reload the page." />;
  }
  if (!data) return <Missing />;
  return <TextEditor data={data} workerOn={workerOn} isOwner={me.role === "owner"} />;
}

function Missing() {
  return (
    <Card className="mx-auto mt-10 flex max-w-md flex-col items-center gap-3 text-center">
      <p className="font-medium">That edit is not here any more.</p>
      <Link href="/edit-by-text" className="inline-flex min-h-11 items-center justify-center rounded-lg bg-indigo-600 px-4 text-sm font-medium text-white hover:bg-indigo-500">
        Open Edit by text
      </Link>
    </Card>
  );
}
