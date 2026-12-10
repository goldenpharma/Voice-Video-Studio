"use client";

import Link from "next/link";
import { useActionState } from "react";
import { Button, TextField } from "@/components/ui";
import { ownerSetupAction, type SetupState } from "./actions";

export function SetupForm({ email }: { email: string }) {
  const [state, action, pending] = useActionState<SetupState, FormData>(ownerSetupAction, null);
  return (
    <form action={action} className="space-y-4">
      <TextField label="Owner email" name="email" type="email" value={email} readOnly />
      <TextField label="Setup code" name="code" type="password" autoComplete="one-time-code" required />
      <TextField label="New password" name="password" type="password" autoComplete="new-password" required minLength={10} hint="At least 10 characters." />
      <TextField label="Repeat password" name="repeat" type="password" autoComplete="new-password" required />
      {state?.error ? (
        <p role="alert" className="text-sm text-accent">
          {state.error}
        </p>
      ) : null}
      {state?.info ? (
        <p role="status" className="text-sm text-green-600 dark:text-green-400">
          {state.info}{" "}
          <Link href="/login" className="underline">
            Go to sign in
          </Link>
        </p>
      ) : null}
      <Button type="submit" className="w-full" loading={pending}>
        Create owner login
      </Button>
    </form>
  );
}
