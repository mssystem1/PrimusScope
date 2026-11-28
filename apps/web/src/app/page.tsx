import { getReadOnlyServingState } from "@primusscope/data";
import { OverviewView } from "../components/data-ui";

export default async function OverviewPage() {
  const { snapshot, mode, indexerStatus } = await getReadOnlyServingState();
  return <OverviewView snapshot={snapshot} mode={mode} indexerStatus={indexerStatus} />;
}
