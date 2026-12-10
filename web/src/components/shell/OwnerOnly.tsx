import { Lock } from "lucide-react";
import { Card } from "@/components/ui";

export function OwnerOnly() {
  return (
    <Card className="mx-auto mt-10 flex max-w-md flex-col items-center gap-3 text-center">
      <Lock className="h-6 w-6 text-zinc-400" aria-hidden />
      <h1 className="font-medium">Only the owner can open this page.</h1>
    </Card>
  );
}
