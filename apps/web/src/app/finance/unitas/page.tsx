import Link from 'next/link';
import { getReadOnlyServingState } from '@primusscope/data';
import { PageIntro } from '../../../components/data-ui';
import { UnitasAnalyticsDashboard } from '../../../components/analytics-dashboards';
import { AnalyticsSelectionError } from '../../../components/analytics-controls';
import { analyticsQueryString, parseAnalyticsPage } from '../../../lib/analytics-query';

export default async function UnitasPage({ searchParams }: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { snapshot } = await getReadOnlyServingState();
  const query = await searchParams;
  const { options, error } = parseAnalyticsPage(query, { range: '30d', interval: 'day' });
  const backHref = Object.keys(query).length ? `/finance?${analyticsQueryString(options)}` : '/finance';

  return <div className="page-content">
    <Link href={backHref} className="back-link">← Finance overview</Link>
    <PageIntro eyebrow="BNB SMART CHAIN · PUBLIC POOL" title="Shared Unitas strategy"
      description="Public assets, share supply, yield, and flows for the underlying pool referenced by the two Primus vault routes." />
    <div className="analytics-scope-note"><p><strong>USDu</strong> is the asset held by the pool. <strong>sUSDu</strong> represents a share of the pool. The figures below apply to the entire public Unitas pool.</p></div>
    {error ? <AnalyticsSelectionError action="/finance/unitas" /> : <UnitasAnalyticsDashboard snapshot={snapshot} options={options} />}
  </div>;
}
