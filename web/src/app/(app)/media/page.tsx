import { redirect } from "next/navigation";

/** The old menu address for Photos & media. */
export default function MediaRedirect() {
  redirect("/assets");
}
