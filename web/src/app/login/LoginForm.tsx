"use client";

import { useActionState, useState } from "react";
import { Button, TextField } from "@/components/ui";
import { magicLinkAction, signInAction, type FormState } from "./actions";

export function LoginForm({ initialMessage, next }: { initialMessage?: string; next?: string }) {
  const [mode, setMode] = useState<"password" | "link">("password");
  const [signInState, signIn, signingIn] = useActionState<FormState, FormData>(signInAction, null);
  const [linkState, sendLink, sending] = useActionState<FormState, FormData>(magicLinkAction, null);
  const state = mode === "password" ? signInState : linkState;
  const message = state?.error ?? state?.info ?? (state ? undefined : initialMessage);

  return (
    <form action={mode === "password" ? signIn : sendLink} className="space-y-4" noValidate>
      {next ? <input type="hidden" name="next" value={next} /> : null}
      <TextField label="Email" name="email" type="email" autoComplete="email" required inputMode="email" />
      {mode === "password" ? (
        <TextField label="Password" name="password" type="password" autoComplete="current-password" required />
      ) : null}
      {message ? (
        <p role={state?.error ? "alert" : "status"} className={state?.error ? "text-sm text-accent" : "text-sm text-green-600 dark:text-green-400"}>
          {message}
        </p>
      ) : null}
      {mode === "password" ? (
        <Button type="submit" className="w-full" loading={signingIn}>
          Sign in
        </Button>
      ) : (
        <Button type="submit" className="w-full" loading={sending}>
          Email me a sign-in link
        </Button>
      )}
      <button
        type="button"
        onClick={() => setMode(mode === "password" ? "link" : "password")}
        className="min-h-11 w-full text-sm text-indigo-600 hover:underline dark:text-indigo-400"
      >
        {mode === "password" ? "Email me a sign-in link instead" : "Use my password instead"}
      </button>
    </form>
  );
}
