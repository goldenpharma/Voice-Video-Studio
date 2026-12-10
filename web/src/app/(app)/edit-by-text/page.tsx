import type { Metadata } from "next";
import { requireMember } from "@/lib/auth";
import { PageHeader } from "@/components/shell/PageHeader";
import { RetryError } from "@/components/projects/RetryError";
import { EditList, type EditCardData } from "@/components/text-edit/EditList";
import { listEdits } from "@/lib/text-edits";
import { workerConnected } from "@/lib/worker-config";

export const metadata: Metadata = { title: "Edit by text" };
export const dynamic = "force-dynamic";

export default async function EditByTextPage() {
  const member = await requireMember();
  let cards: EditCardData[];
  let workerOn: boolean;
  try {
    [cards, workerOn] = await Promise.all([listEdits(), workerConnected()]);
  } catch {
    return <RetryError reason="Could not load your edits." fix="Check your internet and reload the page." />;
  }
  return (
    <>
      <PageHeader title="Edit by text" line="Upload a recording, then edit it like a document." />
      <EditList cards={cards} workerOn={workerOn} isOwner={member.role === "owner"} />
    </>
  );
}
