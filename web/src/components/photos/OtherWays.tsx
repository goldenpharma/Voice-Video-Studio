"use client";

import { useState } from "react";
import { Link2 } from "lucide-react";
import { Button, NotConnected, cn, inputClass, useToast } from "@/components/ui";
import { UploadDrop } from "@/components/voiceover/UploadDrop";
import { LINK_LICENCES, checkMediaFile, linkProblem, type Slot } from "@/lib/assets-core";
import { addUploadAction, pasteLinkAction, prepareAssetUploadAction } from "@/app/(app)/projects/[id]/photos-actions";

/**
 * Upload a file (photos up to 50 MB, recordings up to 2 GB) or paste an image link (credit line and licence
 * required). The "real, identifiable person" tick is owner-only, here and on the server.
 */
export function OtherWays({
  projectId,
  sceneId,
  slot,
  need,
  isOwner,
  workerOn,
  onDone,
  library = false,
}: {
  projectId: string | null;
  sceneId: string | null;
  slot: Slot;
  need: "photo" | "recording" | null;
  isOwner: boolean;
  workerOn: boolean;
  onDone: () => void;
  library?: boolean;
}) {
  const toast = useToast();
  const [realPerson, setRealPerson] = useState(false);
  const [url, setUrl] = useState("");
  const [credit, setCredit] = useState("");
  const [licence, setLicence] = useState<string>("");
  const [pageUrl, setPageUrl] = useState("");
  const [busy, setBusy] = useState(false);
  const [linkError, setLinkError] = useState<string | null>(null);

  const accept = need === "recording" ? ".mp4,.mov,.webm,video/mp4,video/quicktime,video/webm" : need === "photo" ? ".jpg,.jpeg,.png,.webp,image/jpeg,image/png,image/webp" : ".jpg,.jpeg,.png,.webp,.mp4,.mov,.webm";

  if (!workerOn) {
    return (
      <div className="space-y-2">
        <h3 className="font-heading text-lg">{library ? "Upload" : "Other ways"}</h3>
        <NotConnected isOwner={isOwner} what="Worker" />
      </div>
    );
  }

  return (
    <div className="space-y-4">
      <h3 className="font-heading text-lg">{library ? "Upload" : "Other ways"}</h3>
      <div className="space-y-2">
        <UploadDrop
          label={need === "recording" ? "Upload a screen recording" : "Upload a file"}
          hint={need === "recording" ? "MP4, MOV or WebM, up to 2 GB." : need === "photo" ? "JPG, PNG or WebP, up to 50 MB." : "Photos up to 50 MB; recordings up to 2 GB."}
          accept={accept}
          check={(name, bytes) => {
            const c = checkMediaFile(name, bytes);
            if (!c.ok) return c.error;
            if (need && c.kind !== need) return need === "photo" ? "This scene needs a photo, not a recording." : "This scene needs a screen recording, not a photo.";
            return null;
          }}
          prepare={(name, bytes) => prepareAssetUploadAction(projectId, name, bytes)}
          finish={async (target, file) => {
            const r = await addUploadAction(projectId, sceneId, slot, { path: target.path, bytes: file.size, fileName: file.name, realPerson });
            if (!r.ok) {
              toast(r.error, "error");
              return false;
            }
            toast(r.message ?? "Uploaded. Checking its size and sharpness now.");
            setRealPerson(false);
            onDone();
            return true;
          }}
        />
        {need !== "recording" ? (
          isOwner ? (
            <div className="space-y-1">
              <label className="flex min-h-11 items-start gap-2 text-sm">
                <input type="checkbox" className="mt-1 h-5 w-5" checked={realPerson} onChange={(e) => setRealPerson(e.target.checked)} />
                <span>This photo shows a real, identifiable person (I am supplying it myself)</span>
              </label>
              {realPerson ? <p className="text-sm text-amber-700 dark:text-amber-400">News and press photos can get a copyright claim.</p> : null}
            </div>
          ) : (
            <p className="text-sm text-zinc-500 dark:text-zinc-400">Photos of real people are added by the owner.</p>
          )
        ) : null}
      </div>

      {need !== "recording" && !library ? (
        <form
          className="space-y-2"
          onSubmit={async (e) => {
            e.preventDefault();
            const bad = linkProblem(url) ?? (!credit.trim() ? "Add a credit line (who made the photo and where it is from)." : !licence ? "Choose the photo's licence." : null);
            setLinkError(bad);
            if (bad || !projectId || !sceneId) return;
            setBusy(true);
            try {
              const r = await pasteLinkAction(projectId, sceneId, slot, { url, creditLine: credit, licence, pageUrl });
              if (!r.ok) setLinkError(r.error);
              else {
                toast("Fetching the photo and checking its size and sharpness.");
                setUrl("");
                setCredit("");
                setLicence("");
                setPageUrl("");
                onDone();
              }
            } finally {
              setBusy(false);
            }
          }}
        >
          <p className="flex items-center gap-2 text-sm font-medium">
            <Link2 className="h-4 w-4" aria-hidden /> Paste a link
          </p>
          <label className="block text-sm">
            <span>Image address</span>
            <input className={cn(inputClass, "mt-1")} type="url" inputMode="url" placeholder="https://…/photo.jpg" value={url} onChange={(e) => setUrl(e.target.value)} />
          </label>
          <label className="block text-sm">
            <span>Credit line (required)</span>
            <input className={cn(inputClass, "mt-1")} placeholder="Photo by Jane Doe, CC BY 2.0" value={credit} maxLength={500} onChange={(e) => setCredit(e.target.value)} />
          </label>
          <div className="grid gap-2 sm:grid-cols-2">
            <label className="block text-sm">
              <span>Licence</span>
              <select className={cn(inputClass, "mt-1")} value={licence} onChange={(e) => setLicence(e.target.value)}>
                <option value="">Choose…</option>
                {LINK_LICENCES.map((l) => (
                  <option key={l} value={l}>
                    {l}
                  </option>
                ))}
              </select>
            </label>
            <label className="block text-sm">
              <span>Source page</span>
              <input className={cn(inputClass, "mt-1")} type="url" inputMode="url" placeholder="https://…" value={pageUrl} onChange={(e) => setPageUrl(e.target.value)} />
            </label>
          </div>
          {linkError ? <p className="text-sm text-accent">{linkError}</p> : null}
          <Button type="submit" variant="secondary" disabled={busy || !projectId || !sceneId}>
            Fetch this photo
          </Button>
        </form>
      ) : null}
    </div>
  );
}
