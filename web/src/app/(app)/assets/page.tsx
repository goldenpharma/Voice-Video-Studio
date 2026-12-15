import type { Metadata } from "next";
import { requireMember } from "@/lib/auth";
import { PageHeader } from "@/components/shell/PageHeader";
import { RetryError } from "@/components/projects/RetryError";
import { MediaLibrary } from "@/components/photos/MediaLibrary";
import { libraryView, type LibraryFilter, type LibraryView } from "@/lib/assets";
import { ASSET_KINDS, type AssetKind } from "@/lib/assets-core";
import { workerConnected } from "@/lib/worker-config";

export const metadata: Metadata = { title: "Photos & media" };
export const dynamic = "force-dynamic";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/** Photos & media (Phase 8): everything collected across videos. Files go after 24 hours; records stay. */
export default async function AssetsPage({ searchParams }: { searchParams: Promise<{ project?: string; kind?: string; file?: string; saved?: string }> }) {
  const member = await requireMember();
  const sp = await searchParams;
  const filter: LibraryFilter = {
    projectId: sp.project && UUID.test(sp.project) ? sp.project : null,
    kind: ASSET_KINDS.includes(sp.kind as AssetKind) ? (sp.kind as AssetKind) : null,
    file: sp.file === "here" || sp.file === "deleted" ? sp.file : null,
    saved: sp.saved === "1",
  };
  let view: LibraryView;
  let workerOn = false;
  try {
    [view, workerOn] = await Promise.all([libraryView(filter), workerConnected()]);
  } catch {
    return <RetryError reason="Could not load your photos and media." fix="Reload the page." />;
  }
  return (
    <div>
      <PageHeader title="Photos & media" line="Real photos and recordings collected for your videos, with their credits and quality numbers." />
      {/* No <Suspense> skeleton here: the library runs actions then router.refresh(), and a Suspense boundary made the refreshed data sometimes not show. */}
      <MediaLibrary items={view.items} projects={view.projects} filter={filter} isOwner={member.role === "owner"} workerOn={workerOn} savedCount={view.savedCount} savedLimit={view.savedLimit} />
    </div>
  );
}
