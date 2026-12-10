"use client";

import * as tus from "tus-js-client";
import { RESUMABLE_OVER_BYTES } from "@/lib/projects-core";

/**
 * Sends a file from the browser straight to Supabase Storage with a signed upload from the server
 * (nothing large passes through Vercel). Files over 6 MB use resumable (tus) uploads in 6 MB pieces,
 * so "Resume" carries on from the last finished piece after a dropped connection.
 */

export type UploadTarget = { path: string; token: string; signedUrl: string; tusEndpoint: string | null };

export type UploadEvents = {
  onProgress?: (sent: number, total: number) => void;
  onSuccess: () => void;
  onError: (message: string) => void;
};

export type UploadHandle = { resume: () => void; abort: () => void };

export const UPLOAD_STOPPED = "Upload stopped. Check your internet and try again.";

type TusUploadCtor = new (file: File | Blob, options: tus.UploadOptions) => {
  start: () => void;
  abort: (shouldTerminate?: boolean) => Promise<void>;
  findPreviousUploads: () => Promise<tus.PreviousUpload[]>;
  resumeFromPreviousUpload: (u: tus.PreviousUpload) => void;
};

export type UploadDeps = {
  Upload?: TusUploadCtor;
  /** Small-file upload (PUT to the signed URL). */
  putSmall?: (target: UploadTarget, file: File) => Promise<void>;
};

async function defaultPutSmall(target: UploadTarget, file: File): Promise<void> {
  const body = new FormData();
  body.append("cacheControl", "3600");
  body.append("", file);
  const res = await fetch(target.signedUrl, { method: "PUT", body, headers: { "x-upsert": "false" } });
  if (!res.ok) throw new Error("upload failed");
}

export function startUpload(file: File, target: UploadTarget, events: UploadEvents, deps: UploadDeps = {}): UploadHandle {
  const resumable = file.size > RESUMABLE_OVER_BYTES && target.tusEndpoint;

  if (!resumable) {
    let stopped = false;
    const run = () => {
      stopped = false;
      events.onProgress?.(0, file.size);
      (deps.putSmall ?? defaultPutSmall)(target, file).then(
        () => {
          if (stopped) return;
          events.onProgress?.(file.size, file.size);
          events.onSuccess();
        },
        () => {
          if (!stopped) events.onError(UPLOAD_STOPPED);
        },
      );
    };
    run();
    return {
      resume: run,
      abort: () => {
        stopped = true;
      },
    };
  }

  const Upload = deps.Upload ?? (tus.Upload as unknown as TusUploadCtor);
  const upload = new Upload(file, {
    endpoint: target.tusEndpoint!,
    chunkSize: RESUMABLE_OVER_BYTES,
    retryDelays: [0, 3000, 5000, 10000],
    removeFingerprintOnSuccess: true,
    headers: { "x-signature": target.token, "x-upsert": "false" },
    metadata: {
      bucketName: "studio-media",
      objectName: target.path,
      contentType: file.type || "application/octet-stream",
      cacheControl: "3600",
    },
    onProgress: (sent, total) => events.onProgress?.(sent, total),
    onSuccess: () => events.onSuccess(),
    onError: () => events.onError(UPLOAD_STOPPED),
  });
  const begin = () =>
    upload.findPreviousUploads().then(
      (prev) => {
        if (prev[0]) upload.resumeFromPreviousUpload(prev[0]);
        upload.start();
      },
      () => upload.start(),
    );
  void begin();
  return {
    // The same upload object remembers how much was sent, so start() carries on from there.
    resume: () => upload.start(),
    abort: () => void upload.abort(false),
  };
}
