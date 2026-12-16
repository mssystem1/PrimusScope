import { buildRequestCoverage, getBscRequestIndex, getReadOnlyServingState } from "@primusscope/data";
import { OverviewView } from "../components/data-ui";

export default async function OverviewPage() {
  const [{ snapshot, mode, indexerStatus }, bsc] = await Promise.all([getReadOnlyServingState(), getBscRequestIndex()]);
  return <OverviewView snapshot={snapshot} mode={mode} indexerStatus={indexerStatus} requests={buildRequestCoverage(snapshot.network, bsc)} />;
}
