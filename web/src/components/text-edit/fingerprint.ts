"use client";

import { FINGERPRINT_BYTES } from "@/lib/text-edits-core";

/** "<bytes>:<sha256 of the first MiB>" — the same rule as the worker, so the same file is known again after 24 hours. */
export async function fileFingerprint(file: Blob): Promise<string | null> {
  try {
    const head = await file.slice(0, FINGERPRINT_BYTES).arrayBuffer();
    const digest = await crypto.subtle.digest("SHA-256", head);
    const hex = Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, "0")).join("");
    return `${file.size}:${hex}`;
  } catch {
    return null;
  }
}
