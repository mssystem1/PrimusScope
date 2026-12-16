import { ArrowUpRight } from 'lucide-react';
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
  const sameDates = !!combined && [base.window, bsc.window].every(window =>
    window?.from === combined.window.from && window?.to === combined.window.to,
  );
  return <section className="panel request-coverage" aria-label="zkTLS requests by chain">
    <div className="panel-heading"><div><h2>zkTLS requests by chain</h2><p>{period}</p></div></div>
    {sameDates && <p className="request-window">{dates(combined.window)}</p>}
    <dl className="request-coverage-counts">
      {[{ chain: base, name: 'Base', color: 'base' }, { chain: bsc, name: 'BNB Smart Chain', color: 'bsc' }]
        .map(({ chain, name, color }) => <div key={chain.chainId} className="request-coverage-chain">
          <dt><span className={`chain-dot ${color}`} aria-hidden="true" />{name} <small>{chain.chainId}</small>
            {!sameDates && chain.window && <span className="request-row-window">{dates(chain.window)}</span>}
          </dt>
          <dd>{chain.count === null ? 'No data in period' : count.format(chain.count)}</dd>
        </div>)}
      <div className="request-coverage-total">
        <dt>Base + BSC total for shared dates
          {!sameDates && combined && <span className="request-row-window">
            {dates(combined.window)}
            <span>{count.format(combined.baseCount)} Base · {count.format(combined.bscCount)} BSC</span>
          </span>}
        </dt>
        <dd>{combined ? count.format(combined.count) : 'No shared coverage'}</dd>
      </div>
    </dl>
    <div className="panel-footnote request-footnote">
      {reports !== undefined && <span>Base attestor reports · {count.format(reports)}</span>}
      <a className="text-link" href={`https://bscscan.com/address/${bsc.contract}#events`}
        target="_blank" rel="noopener noreferrer">BSC task contract <ArrowUpRight size={14} /></a>
    </div>
  </section>;
}
