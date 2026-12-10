import type { ScheduleView } from "@/lib/uploads";
import { ScheduleSection } from "./ScheduleSection";
import { AfterLiveSection } from "./AfterLiveSection";
import { WrapUpSection } from "./WrapUpSection";

/** Project → Upload tab, below the pack: Schedule (step 11), After it goes live (step 12), Wrap up (step 13). */
export function ScheduleArea({ data, isOwner, readOnly, meName }: { data: ScheduleView; isOwner: boolean; readOnly: boolean; meName: string }) {
  return (
    <div className="space-y-4">
      <ScheduleSection data={data} isOwner={isOwner} readOnly={readOnly} />
      {data.afterLive ? <AfterLiveSection projectId={data.projectId} data={data.afterLive} meName={meName} readOnly={readOnly} /> : null}
      {data.wrapUp ? <WrapUpSection projectId={data.projectId} data={data.wrapUp} isOwner={isOwner} readOnly={readOnly} /> : null}
    </div>
  );
}
