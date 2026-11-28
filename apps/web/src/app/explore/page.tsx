import { getReadOnlyServingState } from "@primusscope/data";
import { ExplorerView } from "../../components/data-ui";

export default async function ExplorerPage() {
  const { snapshot, mode } = await getReadOnlyServingState();
  return <ExplorerView snapshot={snapshot} mode={mode} />;
}
