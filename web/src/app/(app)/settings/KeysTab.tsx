"use client";

import { useState, useTransition } from "react";
import { KeyRound } from "lucide-react";
import { Button, Card, CardHint, CardTitle, Dialog, Pill, TextField, useToast } from "@/components/ui";
import { formatDate } from "@/lib/format";
import { KEY_CARDS, type SecretName, type SecretStatus } from "@/lib/secret-names";
import { removeKeyAction, saveKeyAction } from "./actions";
import { WorkerTest } from "./WorkerTest";
import { VoiceKeyTest } from "./VoiceKeyTest";
import { ClaudeKeyTest, YouTubeKeyTest } from "./ResearchKeyTests";
import { RunpodKeyTest } from "./RunpodKeyTest";
import { GeminiKeyTest } from "./GeminiKeyTest";

const VOICE_TESTS: Record<string, "elevenlabs" | "google_chirp" | "sarvam"> = { elevenlabs: "elevenlabs", google: "google_chirp", sarvam: "sarvam" };

function KeyField({ name, label, status }: { name: SecretName; label: string; status: SecretStatus | undefined }) {
  const toast = useToast();
  const [editing, setEditing] = useState(false);
  const [value, setValue] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [confirmRemove, setConfirmRemove] = useState(false);
  const [pending, start] = useTransition();
  const connected = status?.connected ?? false;

  const save = () =>
    start(async () => {
      setError(null);
      const r = await saveKeyAction(name, value);
      setValue("");
      if (r.ok) {
        setEditing(false);
        toast("Key saved.");
      } else setError(r.error);
    });

  const remove = () =>
    start(async () => {
      const r = await removeKeyAction(name);
      setConfirmRemove(false);
      if (r.ok) toast("Key removed.");
      else toast(r.error, "error");
    });

  return (
    <div className="border-t border-zinc-200 pt-3 first:border-t-0 first:pt-0 dark:border-zinc-800">
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-sm font-medium">{label}</span>
        <Pill tone={connected ? "green" : "grey"}>{connected ? "Connected" : "Not connected yet"}</Pill>
      </div>
      {connected ? (
        <p className="mt-1 text-sm text-zinc-500 dark:text-zinc-400">
          <span className="font-mono">••••••••{status?.last4 ?? ""}</span>
          {status?.savedAt ? <> · saved {formatDate(status.savedAt)}</> : null}
        </p>
      ) : null}
      {editing ? (
        <div className="mt-3 space-y-2">
          <TextField
            label={`Paste ${label.toLowerCase()}`}
            type="password"
            autoComplete="off"
            spellCheck={false}
            value={value}
            onChange={(e) => setValue(e.target.value)}
            error={error}
          />
          <div className="flex flex-wrap gap-2">
            <Button onClick={save} loading={pending} disabled={!value.trim()}>
              Save
            </Button>
            <Button
              variant="ghost"
              onClick={() => {
                setEditing(false);
                setValue("");
                setError(null);
              }}
            >
              Cancel
            </Button>
          </div>
        </div>
      ) : (
        <div className="mt-2 flex flex-wrap gap-2">
          <Button variant="secondary" onClick={() => setEditing(true)}>
            {connected ? "Replace" : "Add key"}
          </Button>
          {connected ? (
            <Button variant="danger" onClick={() => setConfirmRemove(true)}>
              Remove
            </Button>
          ) : null}
        </div>
      )}
      <Dialog
        open={confirmRemove}
        onClose={() => setConfirmRemove(false)}
        title="Remove this key?"
        footer={
          <>
            <Button variant="ghost" onClick={() => setConfirmRemove(false)}>
              Cancel
            </Button>
            <Button variant="accent" onClick={remove} loading={pending}>
              Remove
            </Button>
          </>
        }
      >
        <p className="text-sm">Features that use it will show &ldquo;Not connected yet&rdquo; until you add it again.</p>
      </Dialog>
    </div>
  );
}

export function KeysTab({ statuses }: { statuses: SecretStatus[] }) {
  return (
    <div className="grid gap-4 lg:grid-cols-2">
      {KEY_CARDS.map((card) => (
        <Card key={card.id} id={`key-card-${card.id}`} className="scroll-mt-20">
          <div className="mb-3 flex items-start gap-3">
            <KeyRound className="mt-1 h-5 w-5 shrink-0 text-indigo-600 dark:text-indigo-400" aria-hidden />
            <div>
              <CardTitle>{card.title}</CardTitle>
              <CardHint>{card.line}</CardHint>
            </div>
          </div>
          <div className="space-y-3">
            {card.fields.map((f) => (
              <KeyField key={f.name} name={f.name} label={f.label} status={statuses.find((s) => s.name === f.name)} />
            ))}
            {card.id === "worker" ? (
              <WorkerTest connected={card.fields.every((f) => statuses.find((s) => s.name === f.name)?.connected)} />
            ) : null}
            {VOICE_TESTS[card.id] ? (
              <VoiceKeyTest provider={VOICE_TESTS[card.id]!} connected={card.fields.every((f) => statuses.find((s) => s.name === f.name)?.connected)} />
            ) : null}
            {card.id === "anthropic" ? <ClaudeKeyTest connected={card.fields.every((f) => statuses.find((s) => s.name === f.name)?.connected)} /> : null}
            {card.id === "google" ? <YouTubeKeyTest connected={card.fields.every((f) => statuses.find((s) => s.name === f.name)?.connected)} /> : null}
            {card.id === "gemini" ? (
              <GeminiKeyTest connected={statuses.some((s) => (s.name === "gemini_api_key" || s.name === "google_api_key") && s.connected)} />
            ) : null}
            {card.id === "runpod" ? <RunpodKeyTest connected={card.fields.every((f) => statuses.find((s) => s.name === f.name)?.connected)} /> : null}
          </div>
        </Card>
      ))}
    </div>
  );
}
