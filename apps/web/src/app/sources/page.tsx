import { getBscRequestIndex, DataAccessError, getIndexerStatus, getReadOnlyServingState } from "@primusscope/data";
import { SourcesUnavailableView, SourcesView } from "../../components/data-ui";

export default async function SourcesPage() {
  try {
    const [{ snapshot, mode, indexerStatus }, bsc] = await Promise.all([getReadOnlyServingState(), getBscRequestIndex()]);
    return <SourcesView snapshot={snapshot} bsc={bsc} mode={mode} indexerStatus={indexerStatus ?? await getIndexerStatus()} />;
  } catch (error) {
    if (error instanceof DataAccessError && error.code === 'PUBLICATION_QUARANTINED') {
      return <SourcesUnavailableView status={await getIndexerStatus()} />;
    }
    throw error;
  }
}
