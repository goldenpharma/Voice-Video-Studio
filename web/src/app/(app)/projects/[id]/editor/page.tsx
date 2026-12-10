import type { Metadata } from "next";
import Link from "next/link";
import { requireMember } from "@/lib/auth";
import { editorView } from "@/lib/editor";
import { Card } from "@/components/ui";
import { RetryError } from "@/components/projects/RetryError";
import { EditorScreen } from "@/components/editor/EditorScreen";

export const dynamic = "force-dynamic";

export const metadata: Metadata = { title: "Editor" };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/** Phase 12 — the timeline editor. Every member; phones get watch-and-comment only. */
export default async function EditorPage({ params }: { params: Promise<{ id: string }> }) {
  const me = await requireMember();
  const { id } = await params;
  if (!UUID.test(id)) return <Missing projectId={null} text="That video is not here." />;
  let view: Awaited<ReturnType<typeof editorView>>;
  try {
    view = await editorView(id, me);
  } catch {
    return <RetryError reason="Could not load the editor." fix="Reload the page." />;
  }
  if (!view) return <Missing projectId={null} text="That video is not here." />;
  if ("missing" in view) return <Missing projectId={id} text={view.missing} />;
  return <EditorScreen view={view} />;
}

function Missing({ projectId, text }: { projectId: string | null; text: string }) {
  return (
    <Card className="mx-auto mt-10 flex max-w-md flex-col items-center gap-3 text-center" data-testid="editor-missing">
      <h1 className="font-medium">{text}</h1>
      <Link
        href={projectId ? `/projects/${projectId}?tab=scenes` : "/"}
        className="inline-flex min-h-11 items-center justify-center rounded-lg bg-indigo-600 px-4 text-sm font-medium text-white hover:bg-indigo-500"
      >
        {projectId ? "Open Scenes" : "Go Home"}
      </Link>
    </Card>
  );
}
