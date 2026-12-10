import { describe, expect, it, vi } from "vitest";
import type * as tus from "tus-js-client";
import { UPLOAD_STOPPED, startUpload, type UploadTarget } from "@/lib/upload-client";

const target: UploadTarget = { path: "projects/p/voiceover/x.mp3", token: "tok", signedUrl: "https://x/sign", tusEndpoint: "https://x/storage/v1/upload/resumable/sign" };
const flush = () => new Promise((r) => setTimeout(r, 0));

/** Fake tus upload: sends 6 MB pieces; the connection drops once after the first piece. */
function fakeTus(total: number) {
  const instances: FakeUpload[] = [];
  class FakeUpload {
    offset = 0;
    dropped = false;
    starts = 0;
    constructor(
      public file: Blob,
      public options: tus.UploadOptions,
    ) {
      instances.push(this);
    }
    start() {
      this.starts++;
      const piece = 6 * 1024 * 1024;
      while (this.offset < total) {
        this.offset = Math.min(total, this.offset + piece);
        this.options.onProgress?.(this.offset, total);
        if (!this.dropped) {
          this.dropped = true;
          this.options.onError?.(new Error("network"));
          return;
        }
      }
      this.options.onSuccess?.({ lastResponse: {} as tus.HttpResponse });
    }
    async abort() {}
    async findPreviousUploads() {
      return [];
    }
    resumeFromPreviousUpload() {}
  }
  return { FakeUpload, instances };
}

describe("voiceover upload", () => {
  it("big files resume from where they stopped after a dropped connection", async () => {
    const size = 20 * 1024 * 1024;
    const file = new File([new Uint8Array(size)], "vo.mp3", { type: "audio/mpeg" });
    const { FakeUpload, instances } = fakeTus(size);
    const events = { onProgress: vi.fn(), onSuccess: vi.fn(), onError: vi.fn() };
    const handle = startUpload(file, target, events, { Upload: FakeUpload as never });
    await flush();
    expect(events.onError).toHaveBeenCalledWith(UPLOAD_STOPPED);
    expect(events.onSuccess).not.toHaveBeenCalled();
    const sentBefore = instances[0]!.offset;
    expect(sentBefore).toBe(6 * 1024 * 1024);

    handle.resume();
    expect(instances).toHaveLength(1); // same upload, not a fresh one
    expect(events.onSuccess).toHaveBeenCalledOnce();
    const progress = events.onProgress.mock.calls.map((c) => c[0] as number);
    expect(progress[1]).toBeGreaterThan(sentBefore); // carried on, did not start from 0
    expect(instances[0]!.options.headers).toMatchObject({ "x-signature": "tok" });
    expect(instances[0]!.options.metadata).toMatchObject({ bucketName: "studio-media", objectName: target.path });
  });

  it("small files go in one piece and can be tried again", async () => {
    const file = new File([new Uint8Array(1000)], "vo.mp3", { type: "audio/mpeg" });
    const putSmall = vi.fn().mockRejectedValueOnce(new Error("offline")).mockResolvedValueOnce(undefined);
    const events = { onSuccess: vi.fn(), onError: vi.fn() };
    const handle = startUpload(file, target, events, { putSmall });
    await flush();
    expect(events.onError).toHaveBeenCalledWith(UPLOAD_STOPPED);
    handle.resume();
    await flush();
    expect(events.onSuccess).toHaveBeenCalledOnce();
    expect(putSmall).toHaveBeenCalledTimes(2);
  });
});
