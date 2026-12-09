"use client";

import { Button, NotConnected, type ButtonProps } from "@/components/ui";

/**
 * Every button that starts a worker job uses this. When the worker address or secret is missing it renders
 * the grey "Not connected yet" card instead of the button (editors are told to ask the owner).
 * `connected` comes from `workerConnected()` on the server.
 */
export function JobButton({
  connected,
  isOwner,
  what = "Worker",
  ...button
}: ButtonProps & { connected: boolean; isOwner: boolean; what?: string }) {
  if (!connected) return <NotConnected isOwner={isOwner} what={what} />;
  return <Button {...button} />;
}
