import type { ScheduleView } from "@/lib/uploads";
import { ScheduleSection } from "./ScheduleSection";

/** Project → Upload tab, below the pack: Schedule (step 11), After it goes live (step 12), Wrap up (step 13). */
export function ScheduleArea({ data, isOwner, readOnly }: { data: ScheduleView; isOwner: boolean; readOnly: boolean }) {
  return (
    <div className="space-y-4">
      <ScheduleSection data={data} isOwner={isOwner} readOnly={readOnly} />
    </div>
  );
}
