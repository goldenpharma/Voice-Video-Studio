"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Music, Trash2, Wand2 } from "lucide-react";
import { Button, Card, CardHint, CardTitle, CostTag, NotConnected, Pill, inputClass, useToast } from "@/components/ui";
import { cn } from "@/components/ui/cn";
import { JobProgress } from "@/components/jobs/JobProgress";
import { UploadDrop } from "@/components/voiceover/UploadDrop";
import { isActive } from "@/lib/jobs-core";
import { MUSIC_SECONDS, MUSIC_UNDER, SFX_LEVELS, clock, musicCostInr, musicUploadProblem, type SoundSettings } from "@/lib/render-core";
import type { BuildView } from "@/lib/render";
import { addMusicUploadAction, makeMusicAction, musicUrlAction, prepareMusicUploadAction, removeMusicAction, saveSoundAction } from "@/app/(app)/projects/[id]/build-actions";

/**
 * Sound effects and background music (Phase 9), shared by the Build tab's Sound card and the editor's "Add music"
 * popover (Phase 12): Off/On, upload with the rights tick and credit, make a track with its ₹ cost shown first,
 * level under the voice, fades and loop. In the editor, saving goes through the undo history (`onSave`).
 */
type Props = {
  projectId: string;
  data: Pick<BuildView, "sound" | "music">;
  workerOn: boolean;
  isOwner: boolean;
  readOnly: boolean;
  onSave?: (s: SoundSettings) => Promise<{ ok: true; message?: string } | { ok: false; error: string }>;
  /** Without the card frame and title (inside a popover). */
  bare?: boolean;
};

function Wrap({ bare, children }: { bare: boolean; children: React.ReactNode }) {
  return bare ? <div data-testid="sound-controls">{children}</div> : <Card data-testid="sound-card">{children}</Card>;
}

export function SoundControls({ projectId, data, isOwner, readOnly, workerOn, onSave, bare = false }: Props) {
  const router = useRouter();
  const toast = useToast();
  const initial: SoundSettings = {
    sfxEnabled: data.sound.sfxEnabled,
    sfxLevelDb: data.sound.sfxLevelDb,
    musicEnabled: data.sound.musicEnabled,
    musicUnderDb: data.sound.musicUnderDb,
    fadeIn: data.sound.fadeIn,
    fadeOut: data.sound.fadeOut,
    loop: data.sound.loop,
  };
  const [s, setS] = useState<SoundSettings>(initial);
  const [pending, start] = useTransition();
  const [mode, setMode] = useState<"upload" | "make">("upload");
  const [rights, setRights] = useState(false);
  const [meta, setMeta] = useState({ title: "", artist: "", licence: "", credit: "" });
  const [prompt, setPrompt] = useState("");
  const [seconds, setSeconds] = useState<number>(MUSIC_SECONDS.default);
  const [trackUrl, setTrackUrl] = useState<string | null>(null);
  const dirty = JSON.stringify(s) !== JSON.stringify(initial);
  const track = data.music.track;
  const cost = musicCostInr(seconds, data.music.usdPerMinute, data.music.usdInrRate);
  const musicJob = data.music.job && isActive(data.music.job.status) ? data.music.job : null;

  const save = () =>
    start(async () => {
      const r = onSave ? await onSave(s) : await saveSoundAction(projectId, s);
      if (!r.ok) return toast(r.error, "error");
      toast(r.message ?? "Saved.");
      router.refresh();
    });
  const make = () =>
    start(async () => {
      const r = await makeMusicAction(projectId, prompt, seconds);
      if (!r.ok) return toast(r.error, "error");
      toast(r.message ?? "Making the track.");
      router.refresh();
    });
  const remove = () =>
    start(async () => {
      const r = await removeMusicAction(projectId);
      if (!r.ok) return toast(r.error, "error");
      setTrackUrl(null);
      toast(r.message ?? "Removed.");
      router.refresh();
    });
  const play = () =>
    start(async () => {
      const r = await musicUrlAction(projectId);
      if (r.ok && r.data) setTrackUrl(r.data.url);
      else if (!r.ok) toast(r.error, "error");
    });
  const metaProblem = musicUploadProblem("track.mp3", 1, rights, meta);

  return (
    <Wrap bare={bare}>
      {bare ? null : (
        <>
          <CardTitle>Sound</CardTitle>
          <CardHint>Voice, simple sound effects and optional background music. One loudness pass makes the finished video about −14 LUFS.</CardHint>
        </>
      )}
      <fieldset disabled={readOnly} className="mt-4 space-y-3">
        <label className="flex min-h-11 cursor-pointer items-center gap-3 text-sm">
          <input type="checkbox" role="switch" className="h-5 w-5 accent-indigo-600" checked={s.sfxEnabled} onChange={(e) => setS({ ...s, sfxEnabled: e.target.checked })} data-testid="sfx-switch" />
          Sound effects (clicks, whooshes, ticks)
        </label>
        <div role="group" aria-label="Sound effects level" className="flex flex-wrap gap-1">
          {SFX_LEVELS.map((l) => (
            <Button key={l.db} size="sm" variant={s.sfxLevelDb === l.db ? "primary" : "secondary"} aria-pressed={s.sfxLevelDb === l.db} disabled={!s.sfxEnabled} onClick={() => setS({ ...s, sfxLevelDb: l.db })}>
              {l.label} ({String(l.db).replace("-", "−")} dB)
            </Button>
          ))}
        </div>
        <label className="flex min-h-11 cursor-pointer items-center gap-3 text-sm">
          <input type="checkbox" role="switch" className="h-5 w-5 accent-indigo-600" checked={s.musicEnabled} onChange={(e) => setS({ ...s, musicEnabled: e.target.checked })} data-testid="music-switch" />
          <span>
            Background music
            <span className="block text-xs text-zinc-500 dark:text-zinc-400">Off by default. When on, it stays quietly under the voice and fades in and out.</span>
          </span>
        </label>
        {s.musicEnabled ? (
          <div className="grid gap-3 sm:grid-cols-3">
            <label className="text-sm">
              Under the voice: <span className="tabular-nums">{String(s.musicUnderDb).replace("-", "−")} dB</span>
              <input type="range" min={MUSIC_UNDER.min} max={MUSIC_UNDER.max} step={1} value={s.musicUnderDb} onChange={(e) => setS({ ...s, musicUnderDb: Number(e.target.value) })} className="h-11 w-full accent-indigo-600" />
            </label>
            <label className="text-sm">
              Fade in (s)
              <input type="number" min={0} max={10} step={0.5} value={s.fadeIn} onChange={(e) => setS({ ...s, fadeIn: Number(e.target.value) })} className={cn(inputClass, "mt-1")} />
            </label>
            <label className="text-sm">
              Fade out (s)
              <input type="number" min={0} max={10} step={0.5} value={s.fadeOut} onChange={(e) => setS({ ...s, fadeOut: Number(e.target.value) })} className={cn(inputClass, "mt-1")} />
            </label>
            <label className="flex min-h-11 cursor-pointer items-center gap-3 text-sm sm:col-span-3">
              <input type="checkbox" className="h-5 w-5 accent-indigo-600" checked={s.loop} onChange={(e) => setS({ ...s, loop: e.target.checked })} />
              Loop if the track is shorter
            </label>
          </div>
        ) : null}
      </fieldset>
      {readOnly ? null : (
        <Button className="mt-3" onClick={save} disabled={!dirty || pending} loading={pending && dirty} data-testid="save-sound">
          Save sound settings
        </Button>
      )}

      {s.musicEnabled || track ? (
        <div className="mt-5 border-t border-zinc-200 pt-4 dark:border-zinc-800" data-testid="music-track">
          <h3 className="flex items-center gap-2 text-sm font-semibold">
            <Music className="h-4 w-4" aria-hidden /> Music track
          </h3>
          {track ? (
            <div className="mt-2 flex flex-wrap items-center gap-2 text-sm">
              <span className="font-medium break-words">{track.title || "Untitled track"}</span>
              {track.duration_seconds ? <span className="text-zinc-500 tabular-nums">{clock(track.duration_seconds)}</span> : null}
              <Pill tone={track.state === "ready" ? "green" : track.state === "failed" ? "red" : "amber"}>{track.state === "ready" ? "Ready" : track.state === "failed" ? "Could not read" : "Checking"}</Pill>
              {track.credit_line ? <span className="block w-full text-xs text-zinc-500 dark:text-zinc-400">Credit: {track.credit_line}</span> : null}
              {track.state === "ready" ? (
                <Button size="sm" variant="secondary" onClick={play} disabled={pending}>
                  Play
                </Button>
              ) : null}
              {readOnly ? null : (
                <Button size="sm" variant="ghost" onClick={remove} disabled={pending}>
                  <Trash2 className="h-4 w-4" aria-hidden /> Remove
                </Button>
              )}
              {trackUrl ? <audio className="w-full" src={trackUrl} controls autoPlay /> : null}
            </div>
          ) : (
            <p className="mt-1 text-sm text-zinc-500 dark:text-zinc-400">No track yet.</p>
          )}
          {musicJob ? (
            <div className="mt-3">
              <JobProgress jobId={musicJob.id} initial={musicJob} onFinished={() => router.refresh()} />
            </div>
          ) : null}
          {readOnly ? null : (
            <>
              <div role="tablist" aria-label="Add music" className="mt-3 flex gap-1">
                <Button size="sm" variant={mode === "upload" ? "primary" : "secondary"} aria-pressed={mode === "upload"} onClick={() => setMode("upload")}>
                  Upload a track
                </Button>
                <Button size="sm" variant={mode === "make" ? "primary" : "secondary"} aria-pressed={mode === "make"} onClick={() => setMode("make")}>
                  Make a track
                </Button>
              </div>
              {mode === "upload" ? (
                <div className="mt-3 space-y-3" data-testid="music-upload">
                  <label className="flex min-h-11 cursor-pointer items-start gap-3 text-sm">
                    <input type="checkbox" className="mt-0.5 h-5 w-5 accent-indigo-600" checked={rights} onChange={(e) => setRights(e.target.checked)} data-testid="music-rights" />
                    I have the rights to use this track
                  </label>
                  <div className="grid gap-2 sm:grid-cols-2">
                    {(
                      [
                        ["title", "Title"],
                        ["artist", "Artist"],
                        ["licence", "Licence / where it is from"],
                        ["credit", "Credit line"],
                      ] as const
                    ).map(([k, label]) => (
                      <label key={k} className="text-sm">
                        {label}
                        <input className={cn(inputClass, "mt-1")} value={meta[k]} maxLength={k === "credit" ? 500 : 200} onChange={(e) => setMeta({ ...meta, [k]: e.target.value })} data-testid={`music-${k}`} />
                      </label>
                    ))}
                  </div>
                  <UploadDrop
                    label="Choose an MP3, WAV or M4A file"
                    hint="Up to 50 MB"
                    accept=".mp3,.wav,.m4a,audio/*"
                    disabled={Boolean(metaProblem) || !workerOn}
                    check={(name, bytes) => musicUploadProblem(name, bytes, rights, meta)}
                    prepare={(name, bytes) => prepareMusicUploadAction(projectId, name, bytes)}
                    finish={async (target, file) => {
                      const r = await addMusicUploadAction(projectId, { path: target.path, bytes: file.size, fileName: file.name, rights, meta });
                      if (!r.ok) {
                        toast(r.error, "error");
                        return false;
                      }
                      toast(r.message ?? "Checking the track.");
                      router.refresh();
                      return true;
                    }}
                  />
                  {metaProblem ? <p className="text-xs text-zinc-500 dark:text-zinc-400">{metaProblem}</p> : null}
                </div>
              ) : (
                <div className="mt-3 space-y-3" data-testid="music-make">
                  {!data.music.elevenConnected ? (
                    <NotConnected isOwner={isOwner} what="ElevenLabs" />
                  ) : (
                    <>
                      <label className="block text-sm">
                        Describe the music (instrumental only)
                        <textarea className={cn(inputClass, "mt-1 min-h-20")} maxLength={1000} value={prompt} onChange={(e) => setPrompt(e.target.value)} placeholder="Calm lo-fi piano, slow, warm" />
                      </label>
                      <label className="block text-sm">
                        Length: <span className="tabular-nums">{seconds} s</span>
                        <input type="range" min={MUSIC_SECONDS.min} max={MUSIC_SECONDS.max} step={5} value={seconds} onChange={(e) => setSeconds(Number(e.target.value))} className="h-11 w-full accent-indigo-600" />
                      </label>
                      <div className="flex flex-wrap items-center gap-2">
                        <Button onClick={make} disabled={pending || prompt.trim().length < 3 || !workerOn || Boolean(musicJob)} loading={pending}>
                          <Wand2 className="h-4 w-4" aria-hidden /> Make a track
                        </Button>
                        <CostTag inr={cost.inr} />
                      </div>
                    </>
                  )}
                </div>
              )}
            </>
          )}
        </div>
      ) : null}
    </Wrap>
  );
}

