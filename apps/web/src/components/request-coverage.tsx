const count = new Intl.NumberFormat('en-US');

export function RequestCoverage({ requests, period, reports }: {
  requests: number | null;
  period: string;
  reports?: number;
}) {
  const measured = requests === null ? 'No measured coverage' : count.format(requests);
  return <section className="panel request-coverage" aria-label="zkTLS requests by chain">
    <div className="panel-heading"><div><h2>zkTLS requests by chain</h2><p>{period}</p></div></div>
    <dl className="request-coverage-counts">
      <div><dt><span className="chain-dot base" aria-hidden="true" />Base <small>8453</small></dt><dd>{measured}</dd></div>
      <div><dt><span className="chain-dot bsc" aria-hidden="true" />BNB Smart Chain <small>56</small></dt><dd className="muted">Outside request coverage</dd></div>
      <div className="request-coverage-total"><dt>Total covered requests</dt><dd>{measured}</dd></div>
      <div><dt>Base + BSC total</dt><dd className="muted">Awaiting BSC coverage</dd></div>
    </dl>
    {reports !== undefined && <div className="panel-footnote">Base attestor reports · {count.format(reports)}</div>}
  </section>;
}
