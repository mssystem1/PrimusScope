import type { RequestCoverageData } from '@primusscope/data';

const count = new Intl.NumberFormat('en-US');
const date = new Intl.DateTimeFormat('en-GB', {
  timeZone: 'UTC', day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit',
});
const dates = ({ from, to }: { from: string; to: string }) =>
  `${date.format(new Date(from))} – ${date.format(new Date(to))} UTC`;

export function RequestCoverage({ data, period, reports }: {
  data: RequestCoverageData;
  period: string;
  reports?: number;
}) {
  const { base, bsc, combined } = data;
  return <section className="panel request-coverage" aria-label="zkTLS requests by chain">
    <div className="panel-heading"><div><h2>zkTLS requests by chain</h2><p>{period}</p></div></div>
    {combined && <p className="request-window">
      {combined.completeForSelection ? 'Both chains in selected period' : 'Shared coverage'}<br />
      <span>{dates(combined.window)}</span>
    </p>}
    <dl className="request-coverage-counts">
      <div><dt><span className="chain-dot base" aria-hidden="true" />Base <small>8453</small></dt>
        <dd>{combined ? count.format(combined.baseCount) : base.count === null ? 'No data in period' : count.format(base.count)}</dd></div>
      <div><dt><span className="chain-dot bsc" aria-hidden="true" />BNB Smart Chain <small>56</small></dt>
        <dd>{combined ? count.format(combined.bscCount) : bsc.count === null ? 'No data in period' : count.format(bsc.count)}</dd></div>
      <div className="request-coverage-total"><dt>Base + BSC total</dt>
        <dd>{combined ? count.format(combined.count) : 'No shared coverage'}</dd></div>
    </dl>
    <div className="panel-footnote request-footnote">
      {base.count !== null && base.count !== combined?.baseCount && base.window &&
        <span>Base across its own coverage · {count.format(base.count)}<br />{dates(base.window)}</span>}
      {bsc.count !== null && bsc.count !== combined?.bscCount && bsc.window &&
        <span>BSC across its own coverage · {count.format(bsc.count)}<br />{dates(bsc.window)}</span>}
      {reports !== undefined && <span>Base attestor reports · {count.format(reports)}</span>}
      <a className="text-link" href={`https://bscscan.com/address/${bsc.contract}#events`}
        target="_blank" rel="noopener noreferrer">BSC task contract ↗</a>
    </div>
  </section>;
}
