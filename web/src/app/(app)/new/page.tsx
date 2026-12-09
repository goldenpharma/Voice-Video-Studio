import { redirect } from "next/navigation";

/** Old short link for New video. */
export default async function NewRedirect({ searchParams }: { searchParams: Promise<{ start?: string }> }) {
  const { start } = await searchParams;
  redirect(start ? `/projects/new?start=${encodeURIComponent(start)}` : "/projects/new");
}
