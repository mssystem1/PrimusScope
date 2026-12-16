import type { BscRequestIndex } from '@primusscope/storage/bsc-requests';
import Link from "next/link";
import type { ReactNode } from "react";
import { ArrowDownRight, ArrowRight, ArrowUpRight, Activity, Bookmark, Boxes, Braces, CheckCircle2, ChevronRight, Clock3, Code2, Database, FileJson, Fingerprint, GitBranch, Info, Layers3, Search, Shield, TriangleAlert } from "lucide-react";
import type { ObservationSet } from "@primusscope/api-schema";
import { countTaskRequests, getCoverageCatchUp, observedFinanceBatchTimings, type PublicIndexerStatus, type RequestCoverageData } from "@primusscope/data";
import { ApiPlayground, CopyButton, ExplorerSearch, PublicWorkspace, RefreshObservations, SaveButton } from "./public-actions";

import {OverviewSavedChanges} from './saved-changes';
import { RequestCoverage } from './request-coverage';

export type ObservationMode = "recorded_observations" | "indexed_observations";
type ModeProps = { mode?: ObservationMode };

type Coverage = ObservationSet["finance"]["coverage"];
type FinanceEvent = ObservationSet["finance"]["events"][number];
type NetworkEvent = ObservationSet["network"]["events"][number];
type Batch = { key: string; contractAddress: string; batchId: string; routeId: string; role: string; events: FinanceEvent[] };

export const number = (value: number | string) => new Intl.NumberFormat("en-US").format(typeof value === "string" && /^[0-9]+$/.test(value) ? BigInt(value) : Number(value));
export const shortHash = (value: string, width = 6) => `${value.slice(0, width + 2)}…${value.slice(-width)}`;
export const date = (value: string | null) => value ? new Intl.DateTimeFormat("en-GB", { timeZone: "UTC", day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" }).format(new Date(value)) + " UTC" : "Timestamp not sampled";
export const routeLabel = (value: string) => value.includes("usdt") ? "USDT / eUSDT" : "U / eU";
export const batchHref = (address: string, batch: string) => `/finance/batches/${address}/${batch}`;
export const taskHref = (address: string, task: string) => `/network/tasks/8453/${address}/${task}`;
const friendly: Record<string, string> = { AggregateDispatched: "Batch dispatched", AggregateFinalized: "Batch finalized", AggregateCanceled: "Batch canceled", StepAdvanced: "Execution step advanced", Recovered: "Recovery observed", SubmitTask: "Task requested", ReportResult: "Attestor report", WithdrawBalance: "Balance withdrawal", CallbackFailed: "Callback failed" };
const nativeNames = ["Initialized", "Success", "Partial success", "Partial success settled", "Failed"];
const nativeTone = (code: number | undefined) => code === 1 ? "success" : code === 4 ? "warning" : "neutral";

type EventPosition = { blockNumber: string; logIndex: string; transactionHash: string };
function compareEvents(a: EventPosition, b: EventPosition) {
  for (const field of ["blockNumber", "logIndex"] as const) {
    const left = BigInt(a[field]), right = BigInt(b[field]);
    if (left !== right) return left < right ? -1 : 1;
  }
  return a.transactionHash.localeCompare(b.transactionHash);
}

export function PageIntro({ eyebrow, title, description, children }: { eyebrow: string; title: string; description: string; children?: React.ReactNode }) {
  return <div className="page-intro"><div><span className="eyebrow">{eyebrow}</span><h1>{title}</h1><p>{description}</p></div>{children && <div className="intro-actions">{children}</div>}</div>;
}

export function IndexerStatusPanel({ status }: { status: PublicIndexerStatus }) {
  const publicationLabel = status.publication === "quarantined" ? "Publication paused" : status.publication === "empty" ? "Awaiting validated data" : "Stored data available";
  const statusTime = (value: string | null) => value ? new Intl.DateTimeFormat("en-GB", { timeZone: "UTC", day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit", second: "2-digit" }).format(new Date(value)) + " UTC" : "Not measured";
  const interval = status.intervalMinutes;
  const intervalLabel = typeof interval !== 'number' ? 'interval not recorded' : interval % 60 === 0 ? `${interval / 60} ${interval === 60 ? 'hour' : 'hours'}` : `${interval} minutes`;
  return <section className="panel indexer-panel" aria-labelledby="indexer-status-title">
    <div className="panel-heading"><div><span className="eyebrow">{status.storage === "hosted_postgres" ? "NEON HISTORICAL STORE" : status.storage === "hosted_blob" ? "VERCEL BLOB COLLECTION" : "LOCAL COLLECTION"}</span><h2 id="indexer-status-title">Indexer status</h2><p>Last committed data and collector attempts are shown separately.</p></div><span className={`pill ${status.publication === "available" ? "subtle" : "amber"}`}>{publicationLabel}</span></div>
    {status.storage === "hosted_blob"&&<div className="notice"><p>New observations are stored in private Vercel Blob. Neon remains a separate read-only history store. <Link className="text-link" href="/history">Browse Neon history →</Link></p></div>}
    {status.collectorFailure&&<div className="notice" role="status"><TriangleAlert size={18}/><p><strong>The latest collection attempt failed.</strong> {status.collectorFailure.code} at {statusTime(status.collectorFailure.failedAt)}. The validated publication remains available; per-domain source status below may be stale.</p></div>}
    {status.capacity&&((status.capacity.publicationBytes/status.capacity.publicationLimitBytes)>=.8||(status.capacity.networkEvents/status.capacity.networkEventLimit)>=.8)&&<div className="notice" role="status"><TriangleAlert size={18}/><p><strong>Collection is nearing its bounded storage limits.</strong> Publication size: {Math.round(100*status.capacity.publicationBytes/status.capacity.publicationLimitBytes)}% of {number(status.capacity.publicationLimitBytes)} bytes; Network events: {Math.round(100*status.capacity.networkEvents/status.capacity.networkEventLimit)}% of {number(status.capacity.networkEventLimit)}. These caps bound retained history; they do not promise unlimited history.</p></div>}
    <div className="indexer-context"><Clock3 size={17} aria-hidden="true" /><p><strong>{status.collectionMode === "scheduled" ? `Scheduled collection · ${intervalLabel}.` : "Bounded collection runs."}</strong> A completed run does not mean a collector is still running. Head comparisons below apply only to the time that head was observed.</p></div>
    <div className="indexer-domains">{status.domains.map((domain) => <section className="indexer-domain" key={domain.domain} aria-label={domain.domain === "finance" ? "Finance indexer status" : "Network indexer status"}>
      <div className="indexer-domain-heading"><h3><span className={`chain-dot ${domain.domain === "finance" ? "bsc" : "base"}`} />{domain.domain === "finance" ? "Finance · BSC" : "Network · Base"}</h3><span className={`event-status ${domain.quarantined || domain.lastOutcome === "failed" || domain.stale ? "warning" : "neutral"}`}><span />{domain.quarantined ? "Quarantined" : domain.lastOutcome === "failed" ? "Last attempt failed" : domain.stale ? "Collection overdue" : domain.lastOutcome === "advanced" ? "Range committed" : domain.lastOutcome === "idle" ? "No new eligible blocks" : "Not run"}</span></div>
      <dl className="indexer-facts">
        <div><dt>Latest indexed block</dt><dd className="mono">{number(domain.toBlock)}</dd></div>
        <div><dt>Next block to scan</dt><dd className="mono">{number(domain.nextBlock)}</dd></div>
        <div><dt>Finalized head observed</dt><dd className="mono">{domain.targetFinalizedBlock === null ? "Not measured" : number(domain.targetFinalizedBlock)}</dd></div>
        <div><dt>Blocks behind that head</dt><dd>{domain.lagBlocks === null ? "Unknown" : domain.stale ? `Stale · ${number(domain.lagBlocks)} at ${statusTime(domain.asObservedAt)}` : number(domain.lagBlocks)}</dd></div>
        <div><dt>Head observed at</dt><dd>{statusTime(domain.asObservedAt)}</dd></div>
        <div><dt>Finalized head source time</dt><dd>{statusTime(domain.sourceAsOf)}</dd></div>
        <div><dt>Indexed source block time</dt><dd>{statusTime(domain.toTime)}</dd></div>
        <div><dt>Coverage validated at</dt><dd>{statusTime(domain.observedAt)}</dd></div>
        <div><dt>Last collector attempt</dt><dd>{domain.lastAttemptAt ? statusTime(domain.lastAttemptAt) : "Not run"}</dd></div>
        <div><dt>Last successful run</dt><dd>{domain.lastSuccessAt ? statusTime(domain.lastSuccessAt) : "Not run"}</dd></div>
        {domain.lastErrorCode && <div><dt>Last issue code</dt><dd><code>{domain.lastErrorCode}</code></dd></div>}
        {domain.retryAfterSeconds !== null && <div><dt>Provider retry delay</dt><dd>{number(domain.retryAfterSeconds)} seconds</dd></div>}
        {domain.nextRetryAt && <div><dt>Next allowed attempt</dt><dd><time dateTime={domain.nextRetryAt}>{statusTime(domain.nextRetryAt)}</time></dd></div>}
      </dl>
      {domain.quarantined && <p className="indexer-warning">Publication is paused for this scope until canonical-chain consistency is restored.</p>}
      {domain.stale && <p className="indexer-warning">This source status is stale. The displayed lag is from the last observed head and does not describe the current chain head.</p>}
      {domain.lastOutcome === "failed" && !domain.quarantined && <p className="indexer-warning">The collector did not complete its latest attempt. Completed validated ranges remain available; the failed range did not advance coverage.</p>}
    </section>)}</div>
    <div className="panel-footnote">History begins at the retained sample boundaries. Earlier deployment history and historical ABI coverage remain incomplete. Refreshing this view reads stored data and does not start collection.</div>
  </section>;
}

export function SourcesUnavailableView({ status }: { status: PublicIndexerStatus }) {
  return <div className="page-content"><PageIntro eyebrow="TRUST STARTS WITH SCOPE" title="Sources & coverage" description="Collection status remains visible while public observation data is unavailable."><RefreshObservations /></PageIntro><IndexerStatusPanel status={status} /><div className="notice"><TriangleAlert size={18} /><p><strong>No observation data is being published.</strong> A validated publication must be available before counts, timelines and exports can resume.</p></div></div>;
}

export function CoverageNote({ coverage, compact = false, mode = "recorded_observations",progress }: { coverage: Coverage; compact?: boolean;progress?:PublicIndexerStatus['domains'][number] } & ModeProps) {
  const age = Date.now() - Date.parse(coverage.observedAt);
  const stale = age > 300_000;
  const clockSkew = age < 0;
  const catchingUp=mode==='indexed_observations'&&getCoverageCatchUp(coverage,progress).catchingUp;
  return <div className={`coverage-note ${compact ? "compact" : ""}`}><div><span className={`status-dot ${stale || clockSkew || catchingUp ? "amber" : "teal"}`} /><strong>{catchingUp?"Catching up":mode === "indexed_observations" ? "Indexed coverage" : "Recorded sample"}</strong><span className="coverage-divider">/</span><span>{number(coverage.fromBlock)}–{number(coverage.toBlock)}</span></div><span>Through {date(coverage.toTime)} · validated {date(coverage.observedAt)}{clockSkew ? " · Clock uncertainty" : stale ? (mode === "indexed_observations" ? "" : " · Historical snapshot") : ""}</span></div>;
}

export function CollectionProgressNotice({coverage,domain,status,mode}:{coverage:Coverage;domain:'finance'|'network';status?:PublicIndexerStatus|null;mode:ObservationMode}){
  if(mode!=='indexed_observations'||!status)return null;
  const progress=status.domains.find(item=>item.domain===domain);
  const catchUp=getCoverageCatchUp(coverage,progress);
  if(!progress||!catchUp.catchingUp)return null;
  const lag=progress.lagBlocks&&BigInt(progress.lagBlocks)>0n?`${number(progress.lagBlocks)} finalized blocks behind.`:'';
  return <div className="notice" role="status"><Clock3 size={18}/><p><strong>{domain==='network'?'Network collection':'Finance batch history'} is catching up.</strong> Data through {date(coverage.toTime)}. Last collected {date(coverage.observedAt)}. {lag} Counts update automatically as recovery advances. <Link className="text-link" href="/sources">View coverage</Link>{status.lastRunUrl&&<> · <a className="text-link" href={status.lastRunUrl} target="_blank" rel="noopener noreferrer">Track recovery</a></>}</p></div>;
}

export function ScopeBanner({ snapshot, mode = "recorded_observations", indexerStatus=null }: { snapshot: ObservationSet; indexerStatus?:PublicIndexerStatus|null } & ModeProps) {
  return <><div className="scope-banner"><div className="scope-icon"><Database size={16} /></div><p><strong>Real observations. Explicit boundaries.</strong> {mode === "indexed_observations" ? "This view reads indexed zkTLS requests and BSC Finance observations. Collection runs in bounded jobs; inspect source status for progress and delays." : "This release shows recorded BSC Finance and Base Network samples. It does not represent all Primus activity."}</p><Link href="/sources">Inspect coverage <ArrowRight size={14} /></Link></div>
    <CollectionProgressNotice coverage={snapshot.finance.coverage} domain="finance" status={indexerStatus} mode={mode}/><CollectionProgressNotice coverage={snapshot.network.coverage} domain="network" status={indexerStatus} mode={mode}/></>;
}

export function MetricCard({ label, value, unit, note, icon: Icon, tone = "teal" }: { label: string; value: number | string; unit?: string; note: string; icon: typeof Activity; tone?: string }) {
  return <div className="metric-card"><div className="metric-label">{label}<Icon size={16} /></div><div className="metric-value">{number(value)}{unit && <span>{unit}</span>}</div><div className="metric-note"><span className={`tiny-dot ${tone}`} />{note}</div></div>;
}

function Provenance({ coverage, metric, formula }: { coverage: Coverage; metric: string; formula: string }) {
  return <details className="provenance"><summary><Info size={13} />Definition & source</summary><div><strong>{metric}</strong><p>{formula}</p><dl><div><dt>Chain</dt><dd>{coverage.chainId === 56 ? "BNB Smart Chain · 56" : "Base · 8453"}</dd></div><div><dt>Coverage</dt><dd>Blocks {number(coverage.fromBlock)}–{number(coverage.toBlock)}</dd></div><div><dt>Finality</dt><dd>Provider-reported finalized</dd></div><div><dt>Source block time</dt><dd>{date(coverage.toTime)}</dd></div><div><dt>Registered scope</dt><dd>{coverage.completeForRegisteredContracts ? "Complete within covered range" : "Partial covered range"}</dd></div><div><dt>Observed</dt><dd>{date(coverage.observedAt)}</dd></div><div><dt>Methodology</dt><dd>1.0.0 · registered contracts only</dd></div></dl><Link href="/sources">Full sources & limitations <ArrowUpRight size={12} /></Link></div></details>;
}

export function NetworkChart({ snapshot }: { snapshot: ObservationSet }) {
  const { coverage, events } = snapshot.network;
  const start = BigInt(coverage.fromBlock), span = BigInt(coverage.toBlock) - start + 1n;
  const bins = Array.from({ length: 16 }, (_, index) => ({ index, requests: 0, reports: 0, from: start + (span * BigInt(index)) / 16n, to: start + (span * BigInt(index + 1)) / 16n - 1n }));
  for (const event of events) {
    const block = BigInt(event.blockNumber);
    const bucket = bins.findIndex((bin) => block >= bin.from && block <= bin.to);
    if (bucket === -1) continue;
    if (event.kind === "SubmitTask") bins[bucket].requests++;
    if (event.kind === "ReportResult") bins[bucket].reports++;
  }
  const max = Math.max(1, ...bins.flatMap((bin) => [bin.requests, bin.reports]));
  const y = (value: number) => 178 - (value / max) * 142;
  return <section className="panel chart-panel"><div className="panel-heading"><div><span className="eyebrow">ZKTLS NETWORK · BASE</span><h2>Activity, with context.</h2><p>Requests and attestor reports across the observed block range.</p></div><Link className="text-link" href="/network">Explore network <ArrowUpRight size={14} /></Link></div><div className="chart-legend"><span><i className="legend-dot teal-bg" />Task requests</span><span><i className="legend-dot blue-bg" />Attestor reports</span><span className="chart-unit">Events / block interval</span></div><div className="chart-container"><svg viewBox="0 0 800 208" role="img" aria-label="Task requests and attestor reports grouped into sixteen block intervals; a data table is available below."><defs><linearGradient id="request-gradient" x1="0" y1="0" x2="0" y2="1"><stop stopColor="#3bd9b1" /><stop offset="1" stopColor="#187d6c" /></linearGradient></defs>{[0, .25, .5, .75, 1].map((fraction) => <g key={fraction}><line x1="38" y1={y(max * fraction)} x2="790" y2={y(max * fraction)} className="chart-gridline" /><text x="25" y={y(max * fraction) + 4} textAnchor="end" className="chart-axis">{Math.round(max * fraction)}</text></g>)}{bins.map((bin, index) => <g key={index}><rect x={48 + index * 46} y={y(bin.requests)} width="14" height={178 - y(bin.requests)} rx="2" fill="url(#request-gradient)" /><rect x={65 + index * 46} y={y(bin.reports)} width="9" height={178 - y(bin.reports)} rx="2" fill="#798be0" opacity=".8" /><title>{`Blocks ${bin.from}–${bin.to}: ${bin.requests} requests, ${bin.reports} reports`}</title></g>)}<text x="40" y="203" className="chart-axis">Block {number(coverage.fromBlock)}</text><text x="788" y="203" className="chart-axis" textAnchor="end">Block {number(coverage.toBlock)}</text></svg></div><div className="chart-bottom"><Provenance coverage={coverage} metric="Requests and reports" formula="Recognized SubmitTask and ReportResult events counted separately. An attestor report is not a completed task or independently verified proof." /><details className="chart-data"><summary>View chart data</summary><div className="table-scroll"><table><caption className="sr-only">Network activity by block interval</caption><thead><tr><th>Block interval</th><th>Requests</th><th>Reports</th></tr></thead><tbody>{bins.map((bin) => <tr key={bin.index}><td className="mono"><Link className="text-link" href={`/network?fromBlock=${bin.from}&toBlock=${bin.to}#activity`} aria-label={`Inspect events in blocks ${bin.from} to ${bin.to}`} prefetch={false}>{bin.from.toString()}–{bin.to.toString()}</Link></td><td>{bin.requests}</td><td>{bin.reports}</td></tr>)}</tbody></table></div></details></div></section>;
}

export function financeBatches(snapshot: ObservationSet): Batch[] {
  const groups = new Map<string, Batch>();
  for (const event of snapshot.finance.events) {
    const contract = snapshot.finance.contracts.find((entry) => entry.address.toLowerCase() === event.contractAddress.toLowerCase());
    const key = `${event.contractAddress}:${event.batchId}`;
    const batch = groups.get(key) ?? { key, contractAddress: event.contractAddress, batchId: event.batchId, routeId: contract?.routeId ?? "", role: contract?.role ?? "", events: [] };
    batch.events.push(event); groups.set(key, batch);
  }
  return Array.from(groups.values()).map((batch) => ({ ...batch, events: batch.events.sort(compareEvents) })).sort((a, b) => compareEvents(b.events.at(-1)!, a.events.at(-1)!));
}

export function BatchTable({ snapshot, routeId, limit }: { snapshot: ObservationSet; routeId?: string; limit?: number }) {
  let batches = financeBatches(snapshot).filter((batch) => !routeId || batch.routeId === routeId);
  if (limit) batches = batches.slice(0, limit);
  return <div className="table-scroll"><table className="batch-table"><caption className="sr-only">Public finance batches in the covered scope</caption><thead><tr><th>Batch</th><th>Vault route</th><th>Operation</th><th>Latest observed event</th><th>Block</th><th><span className="sr-only">Open batch</span></th></tr></thead><tbody>{batches.map((batch) => { const latest = batch.events.at(-1)!; return <tr key={batch.key} id={`batch-${batch.contractAddress}-${batch.batchId}`}><td><Link className="strong-link mono" href={batchHref(batch.contractAddress, batch.batchId)}>#{batch.batchId}</Link></td><td>{routeLabel(batch.routeId)}</td><td><span className="operation-tag">{batch.role === "deposit" ? <ArrowDownRight size={12} /> : <ArrowUpRight size={12} />}{batch.role === "deposit" ? "Deposit" : "Redeem"}</span></td><td><span className={`event-status ${latest.kind === "AggregateFinalized" ? "success" : latest.kind === "AggregateCanceled" ? "warning" : "neutral"}`}><span />{friendly[latest.kind]}</span></td><td className="mono muted">{number(latest.blockNumber)}</td><td><Link className="table-arrow" href={batchHref(batch.contractAddress, batch.batchId)} aria-label={`Open batch ${batch.batchId}`}><ArrowUpRight size={15} /></Link></td></tr>; })}</tbody></table>{!batches.length && <p className="empty-copy">No matching batch events were observed in this covered range.</p>}</div>;
}

export function TaskTable({ snapshot, limit = 8 }: { snapshot: ObservationSet; limit?: number }) {
  const groups = new Map<string, NetworkEvent[]>();
  for (const event of snapshot.network.events) if (event.taskId) groups.set(event.taskId, [...(groups.get(event.taskId) ?? []), event]);
  const tasks = [...groups].map(([id, events]) => [id, events.sort(compareEvents)] as const).sort((a, b) => compareEvents(b[1].at(-1)!, a[1].at(-1)!)).slice(0, limit);
  return <div className="table-scroll"><table><caption className="sr-only">Network tasks in covered observations</caption><thead><tr><th>Task ID</th><th>Observed evidence</th><th>Native state</th><th>Latest block</th><th><span className="sr-only">Open task</span></th></tr></thead><tbody>{tasks.map(([id, events]) => { const state = snapshot.network.stateSamples.find((value) => value.taskId === id); const request = events.some((event) => event.kind === "SubmitTask"), reports = events.filter((event) => event.kind === "ReportResult").length; return <tr key={id}><td><Link className="strong-link mono" href={taskHref(snapshot.network.taskContract, id)}>{shortHash(id)}</Link></td><td><div className="evidence-tags">{request && <span className="mini-tag">Request</span>}{reports > 0 && <span className="mini-tag purple">{reports} {reports === 1 ? "report" : "reports"}</span>}</div></td><td>{state ? <span className={`event-status ${nativeTone(state.nativeStatusCode)}`}><span />{nativeNames[state.nativeStatusCode]}</span> : <span className="muted">Not queried</span>}</td><td className="mono muted">{number(events.at(-1)!.blockNumber)}</td><td><Link className="table-arrow" href={taskHref(snapshot.network.taskContract, id)} aria-label={`Open task ${shortHash(id)}`}><ArrowUpRight size={15} /></Link></td></tr>; })}</tbody></table></div>;
}

export function OverviewView({ snapshot, mode = "recorded_observations", indexerStatus=null, requests }: { snapshot: ObservationSet; indexerStatus?: PublicIndexerStatus | null; requests: RequestCoverageData } & ModeProps) {
  const reports = snapshot.network.events.filter((event) => event.kind === "ReportResult").length;
  const finalized = new Set(snapshot.finance.events.filter(event => event.kind === "AggregateFinalized")
    .map(event => `${event.contractAddress.toLowerCase()}:${event.batchId}`)).size;
  const latency = snapshot.finance.latencySamples[0] ?? observedFinanceBatchTimings(snapshot.finance.events)[0];
  return <div className="page-content"><PageIntro eyebrow="THE PRIMUS ECOSYSTEM, IN FOCUS" title="Ecosystem overview" description="Understand activity. Follow the evidence. Keep track of what matters."><Link className="button button-secondary" href="/explore"><Search size={15} />Explore a task</Link><SaveButton item={{ id: "view:network", title: "Network overview", href: "/network", domain: "view" }} /></PageIntro><ScopeBanner snapshot={snapshot} mode={mode} indexerStatus={indexerStatus} /><div className="overview-chain-scopes">
    <RequestCoverage data={requests} period="All indexed requests per chain" reports={reports} />
    <section className="panel request-coverage" aria-label="BSC Finance activity">
      <div className="panel-heading"><div><h2>BSC Finance activity</h2><p>BNB Smart Chain · 56 · all covered blocks</p></div></div>
      <dl className="request-coverage-counts">
        <div><dt>Finance batch events</dt><dd>{number(snapshot.finance.events.length)}</dd></div>
        <div><dt>Finalized batches</dt><dd>{number(finalized)}</dd></div>
      </dl>
      <div className="panel-footnote"><Link className="text-link" href="/finance">Open Finance dashboards <ArrowRight size={14} /></Link></div>
    </section>
  </div><OverviewSavedChanges /><div className="overview-primary"><NetworkChart snapshot={snapshot} /><section className="panel finance-summary"><div className="panel-heading"><div><span className="eyebrow">CONFIDENTIAL FINANCE</span><h2>Public operations.<br />Private holdings.</h2></div><span className="domain-symbol"><Boxes size={24} /></span></div><p className="finance-summary-copy">A clearer timeline of the batches you can observe, without reconstructing what users hold.</p><div className="finance-counts">{[{ kind: "AggregateDispatched", label: "Dispatched", color: "teal" }, { kind: "AggregateFinalized", label: "Finalized", color: "purple" }, { kind: "AggregateCanceled", label: "Canceled", color: "amber" }].map(({ kind, label, color }) => <div key={kind}><span><i className={`tiny-dot ${color}`} />{label}</span><strong>{snapshot.finance.events.filter((event) => event.kind === kind).length}</strong></div>)}</div><div className="finance-summary-bottom"><span>Two configured vault routes</span><Link className="text-link" href="/finance">Inspect finance <ArrowRight size={15} /></Link></div><Provenance coverage={snapshot.finance.coverage} metric="Batch events" formula="Recognized public aggregator events within the covered block window. Individual encrypted amounts and participant histories are excluded." /></section></div><div className="two-columns"><section className="panel"><div className="panel-heading"><div><h2>Recent public batches</h2><p>Observed operational events on BNB Smart Chain.</p></div><Link className="text-link" href="/finance">View all <ArrowUpRight size={14} /></Link></div><BatchTable snapshot={snapshot} limit={4} /></section><section className="panel insight-card"><div className="insight-icon"><GitBranch size={21} /></div><span className="eyebrow">ONE SOURCE-BACKED LIFECYCLE</span><h2>From dispatch<br />to finalization.</h2>{latency ? <><div className="sample-duration">{number(latency.seconds)}<span>seconds</span></div><p>Time between the observed dispatch and finalization of one public batch.</p><Link className="text-link" href={batchHref(latency.contractAddress, latency.batchId)}>Inspect batch #{latency.batchId} <ArrowRight size={15} /></Link></> : <p>A timing sample requires both dispatch and finalization timestamps for the same batch.</p>}</section></div><div className="section-heading"><h2>Coverage is part of the answer.</h2><Link href="/sources" className="text-link">View source registry <ArrowUpRight size={14} /></Link></div><div className="coverage-grid"><section className="coverage-card"><div className="coverage-card-title"><span className="chain-dot bsc" /><h3>Finance · BSC</h3><span className="pill subtle">4 aggregators</span></div><CoverageNote coverage={snapshot.finance.coverage} mode={mode} progress={indexerStatus?.domains.find(d=>d.domain==='finance')} /><p>Batch event metadata, implementation checks and pinned native-state samples.</p></section><section className="coverage-card"><div className="coverage-card-title"><span className="chain-dot base" /><h3>Network · Base</h3><span className="pill subtle">1 task contract</span></div><CoverageNote coverage={snapshot.network.coverage} mode={mode} progress={indexerStatus?.domains.find(d=>d.domain==='network')} /><p>Requests, per-attestor reports and pinned native-state samples. No proof-validity census.</p></section></div></div>;
}

export function FinanceView({ snapshot, routeId, mode = "recorded_observations", dashboard, selectionQuery = "", indexerStatus = null }: {
  snapshot: ObservationSet; routeId?: string; dashboard: ReactNode; selectionQuery?: string;
  indexerStatus?: PublicIndexerStatus | null;
} & ModeProps) {
  const contracts = snapshot.finance.contracts.filter(contract => !routeId || contract.routeId === routeId);
  const routes = [...new Set(snapshot.finance.contracts.map(contract => contract.routeId))];
  const title = routeId ? `${routeLabel(routeId)} vault route` : "Confidential Finance";
  const batches = financeBatches(snapshot).filter(batch => !routeId || batch.routeId === routeId);
  return <div className="page-content">
    {routeId && <Link href={"/finance" + selectionQuery} className="back-link">← Finance overview</Link>}
    <PageIntro eyebrow="BNB SMART CHAIN · PUBLIC ANALYTICS" title={title}
      description={routeId
        ? `Follow dispatches, finalizations and cancellations from the ${routeLabel(routeId)} deposit and redeem aggregators.`
        : "Choose a vault route for public batch activity, or follow the shared Unitas pool’s assets, yield and flows."}>
      <a className="button button-secondary" href={`/api/v1/exports/metrics.csv?domain=finance${routeId ? `&routeId=${encodeURIComponent(routeId)}` : ""}`}>
        Export events <ArrowDownRight size={15} />
      </a>
    </PageIntro>
    {!routeId && <div className="vault-grid finance-choices">
      {routes.map(id => {
        const label = routeLabel(id);
        const routeAddresses = new Set(snapshot.finance.contracts.filter(contract => contract.routeId === id).map(contract => contract.address.toLowerCase()));
        const eventCount = snapshot.finance.events.filter(event => routeAddresses.has(event.contractAddress.toLowerCase())).length;
        return <section className="panel vault-card" key={id}>
          <div className="vault-card-heading">
            <span className={`token-mark ${id.includes("usdt") ? "usdt" : "u"}`} aria-hidden="true">{id.includes("usdt") ? "₮" : "U"}</span>
            <h2>{label}</h2><span className="pill subtle">BSC</span>
          </div>
          <p>Deposit and redeem batch activity, execution times and source transactions.</p>
          <div className="vault-facts"><div><span>Batch events in coverage</span><strong>{number(eventCount)}</strong></div></div>
          <div className="vault-card-actions">
            <Link className="button button-primary" href={`/finance/vaults/${id}${selectionQuery}`} aria-label={`View ${label} analytics`}>View analytics <ArrowRight size={15} /></Link>
            <SaveButton compact item={{ id: `vault:${id}`, title: `${label} vault route`, href: `/finance/vaults/${id}`, domain: "finance" }} />
          </div>
        </section>;
      })}
      <section className="panel vault-card">
        <div className="vault-card-heading">
          <span className="token-mark unitas" aria-hidden="true"><Layers3 size={22} /></span>
          <h2>Unitas strategy</h2><span className="pill subtle">BSC</span>
        </div>
        <p>Public USDu assets, sUSDu shares, pool yield and deposits and withdrawals across the shared pool.</p>
        <div className="vault-card-actions">
          <Link className="button button-primary" href={`/finance/unitas${selectionQuery}`}>View Unitas analytics <ArrowRight size={15} /></Link>
          <SaveButton compact item={{ id: 'view:unitas', title: 'Unitas strategy', href: '/finance/unitas', domain: 'view' }} />
        </div>
      </section>
    </div>}
    <CollectionProgressNotice coverage={snapshot.finance.coverage} domain="finance" status={indexerStatus} mode={mode} />
    <CoverageNote coverage={snapshot.finance.coverage} mode={mode} progress={indexerStatus?.domains.find(domain => domain.domain === "finance")} />
    {dashboard}
    <section className="panel">
      <div className="panel-heading"><div><h2>Public batch timeline</h2><p>Latest observed event in each batch across the full covered history.</p></div><span className="pill subtle">{number(batches.length)} observed batches</span></div>
      <BatchTable snapshot={snapshot} routeId={routeId} />
      <div className="panel-footnote"><Provenance coverage={snapshot.finance.coverage} metric="Batch activity"
        formula="Public aggregator events grouped by chain, contract address and batch ID." /></div>
    </section>
    <div className="two-columns">
      <section className="panel source-list">
        <div className="panel-heading"><div><h2>Contracts in scope</h2><p>Source metadata for the registered aggregators.</p></div><Database size={17} /></div>
        {contracts.map(contract => <a key={contract.id} className="contract-row" href={`https://bscscan.com/address/${contract.address}#code`} target="_blank" rel="noopener noreferrer">
          <div><strong>{routeLabel(contract.routeId)} · {contract.role} aggregator</strong><span className="mono">{shortHash(contract.address, 8)}</span></div><ArrowUpRight size={15} />
        </a>)}
      </section>
      <section className="panel explanation-panel">
        <Shield size={23} /><h2>Confidential positions</h2>
        <p>These analytics use public batch events. Wallet balances, deposit amounts and claimable positions are private.</p>
        <a className="text-link" href="https://dapp.primuslabs.xyz/" target="_blank" rel="noopener noreferrer">Open official Primus dApp <ArrowUpRight size={14} /></a>
      </section>
    </div>
  </div>;
}

export function NetworkView({ snapshot, mode = "recorded_observations", activity, dashboard,indexerStatus=null }: { snapshot: ObservationSet; activity?: ReactNode; dashboard?: ReactNode;indexerStatus?:PublicIndexerStatus|null } & ModeProps) {
  const events = snapshot.network.events;
  return <div className="page-content"><PageIntro eyebrow="ZKTLS NETWORK" title="zkTLS Network" description="Compare task requests on Base and BNB Smart Chain. Inspect Base report coverage and response latency."><a className="button button-secondary" href={activity?"#activity":"/api/v1/exports/metrics.csv?domain=network"}>Export events <ArrowDownRight size={15} /></a>{!dashboard&&<SaveButton item={{ id: "view:network", title: "Network overview", href: "/network", domain: "view" }} />}</PageIntro><CollectionProgressNotice coverage={snapshot.network.coverage} domain="network" status={indexerStatus} mode={mode}/><CoverageNote coverage={snapshot.network.coverage} mode={mode} progress={indexerStatus?.domains.find(d=>d.domain==="network")}/>{dashboard}<div className="section-heading"><h2>All covered Base activity</h2></div><div className="metrics-grid three"><MetricCard label="Base task requests" value={countTaskRequests(events)} note="Distinct requested task IDs in scope" icon={Activity} /><MetricCard label="Attestor reports" value={events.filter((event) => event.kind === "ReportResult").length} note="Reports are not completed proofs" icon={Fingerprint} tone="purple" /><MetricCard label="Withdrawal events" value={events.filter((event) => event.kind === "WithdrawBalance").length} note="Separate from task outcomes" icon={ArrowUpRight} /></div><NetworkChart snapshot={snapshot} /><div className="notice"><Info size={18} /><p><strong>A report is not a proof-validity result.</strong> Each request can involve several attestors. This covered window is not a creation-cohort completion-rate measurement.</p></div>{activity ?? <section className="panel"><div className="panel-heading"><div><h2>Observed tasks</h2><p>Task identifiers are scoped by chain and contract. Most native states were not queried.</p></div><Link className="text-link" href="/explore">Search a task <Search size={14} /></Link></div><TaskTable snapshot={snapshot} limit={15} /></section>}<section className="panel contract-reference"><GitBranch size={19} /><div><strong>Primus Network task contract</strong><span className="mono">{snapshot.network.taskContract}</span></div><a className="button button-secondary button-small" href={`https://basescan.org/address/${snapshot.network.taskContract}#code`} target="_blank" rel="noopener noreferrer">View source <ArrowUpRight size={14} /></a></section></div>;
}

export function ExplorerView({ snapshot, mode = "recorded_observations" }: { snapshot: ObservationSet } & ModeProps) {
  const { events, stateSamples, taskContract } = snapshot.network;
  const nativeExample = stateSamples.find(sample => events.some(event => event.taskId?.toLowerCase() === sample.taskId.toLowerCase()));
  const example = (nativeExample?.taskId ?? events.findLast(event => event.kind === "SubmitTask")?.taskId
    ?? events.findLast(event => event.taskId !== null)?.taskId)?.toLowerCase();
  const observedKinds = new Set(events.filter(event => event.taskId?.toLowerCase() === example).map(event => event.kind));
  const evidence = observedKinds.has("SubmitTask") && observedKinds.has("ReportResult") ? "Request and report observed"
    : observedKinds.has("SubmitTask") ? "Request observed" : observedKinds.has("ReportResult") ? "Report observed" : "Public events observed";
  return <div className="page-content">
    <PageIntro eyebrow="IDENTIFIERS INTO EVIDENCE" title="Task & Proof Explorer" description="Find a public task, transaction or registered contract within the available source coverage." />
    <ExplorerSearch mode={mode} exampleTask={example ?? undefined} />
    <div className="three-columns explainer-cards">
      <section className="panel"><Search size={21} /><h2>Find the right object</h2><p>A transaction hash and a task ID can share the same format. Matching objects are shown explicitly.</p></section>
      <section className="panel"><GitBranch size={21} /><h2>Read the lifecycle</h2><p>Explore observed requests and reports, native state samples and original transaction links.</p></section>
      <section className="panel"><Shield size={21} /><h2>Understand the boundary</h2><p>Task outcomes and attestation checks are separate. The local inspector supports selected pinned SDK signature checks; task outcomes never receive a proof-valid badge.</p></section>
    </div>
    {example && <section className="panel">
      <div className="panel-heading"><div><h2>A task you can inspect</h2><p>Open the observed timeline and its source transactions.</p></div></div>
      <Link className="sample-object" href={taskHref(taskContract, example)}>
        <span className="domain-icon network"><Fingerprint size={22} /></span>
        <div><span className="eyebrow">BASE · PRIMUS NETWORK</span><strong className="mono">{shortHash(example, 13)}</strong>
          <span>{evidence}{nativeExample && ` · Native ${nativeNames[nativeExample.nativeStatusCode]}`}</span></div>
        <ArrowRight size={19} />
      </Link>
    </section>}
  </div>;
}

export function WorkspaceView() {
  return <div className="page-content"><PageIntro eyebrow="YOUR PUBLIC RESEARCH SPACE" title="Your public workspace" description="Keep useful public objects and views close. Saved locally, with no wallet or account required." /><PublicWorkspace /><section className="notice"><Shield size={19} /><p><strong>Private positions remain separate.</strong> This workspace stores public preferences only. Owner-authorized FHE positions require a supported official integration and are not available in this release.</p></section></div>;
}

export function DevelopersView({ mode = "recorded_observations" }: ModeProps) {
  const sdks = [
    { name: "zkTLS Core SDK", mode: "Local signature checks", package: "@primuslabs/zktls-core-sdk", url: "https://github.com/primus-labs/zktls-core-sdk", text: "Core 0.3.9 signature and application-context checks are available here. Native proof generation remains separate." },
    { name: "Network browser SDK", mode: "Browser · extension", package: "@primuslabs/network-js-sdk", url: "https://docs.primuslabs.xyz/build/for-dapp/install/", text: "Application-facing network integration. Request, report and task status remain separate concepts." },
    { name: "Network Core SDK", mode: "Backend", package: "@primuslabs/network-core-sdk", url: "https://docs.primuslabs.xyz/build/for-backend/install/", text: "Backend-oriented integration with native runtime requirements. Keep it out of anonymous page bundles." },
    { name: "Lightweight Page SDK", mode: "Browser · isolated runtime", package: "@primuslabs/zktls-page-core-sdk", url: "https://docs.primuslabs.xyz/enterprise/page-sdk/overview/", text: "Legacy Page Core 0.2.1 signature checks are available here. Its proof-generation runtime is separate." },
  ];
  return <div className="page-content"><PageIntro eyebrow="BUILD WITH CONTEXT" title="Developer tools" description="Inspect supported attestations locally, diagnose verification attempts, and explore the public API."><Link className="button button-secondary" href="/sources">Source methodology <ArrowUpRight size={15} /></Link></PageIntro><div className="two-columns sdk-feature-links"><Link className="panel sdk-feature-link" href="/developers/verify"><Shield size={24}/><span className="eyebrow">OFFICIAL SDK · OFFLINE WORKER</span><h2>Local attestation inspector</h2><p>Run the pinned SDK signer check. Compare expected recipient, request context and freshness separately.</p><span className="text-link">Open local inspector →</span></Link><Link className="panel sdk-feature-link" href="/developers/apps"><Activity size={24}/><span className="eyebrow">OPT-IN · APPLICATION-SCOPED</span><h2>Developer Studio</h2><p>Record sanitized verification diagnostics for your project, with ownership controls and up to seven-day retention.</p><span className="text-link">Open Developer Studio →</span></Link></div><ApiPlayground mode={mode} /><div className="section-heading"><h2>Official SDK paths</h2><a className="text-link" href="https://docs.primuslabs.xyz/build/overview/" target="_blank" rel="noopener noreferrer">Primus documentation <ArrowUpRight size={14} /></a></div><div className="three-columns sdk-grid">{sdks.map((sdk) => <section className="panel sdk-card" key={sdk.package}><span className="sdk-icon"><Code2 size={21} /></span><span className="pill subtle">{sdk.mode}</span><h3>{sdk.name}</h3><code>{sdk.package}</code><p>{sdk.text}</p><a className="text-link" href={sdk.url} target="_blank" rel="noopener noreferrer">Read official guide <ArrowUpRight size={14} /></a></section>)}</div><section className="panel explanation-panel horizontal"><Braces size={26} /><div><h2>Observability without collecting the proof.</h2><p>Developer Studio records an opt-in, application-scoped sample of supported Primus SDK signature inspections. Client-reported outcomes are separate from public Network activity and cryptographic evidence. Proof contents, credentials, source responses and private balances are excluded.</p></div></section></div>;
}

function StrategyCoveragePanel({ strategy }: { strategy: ObservationSet['finance']['strategy'] }) {
  if (!strategy) return null;
  const ordered = [...strategy.samples].sort((a,b)=>Date.parse(a.timestamp)-Date.parse(b.timestamp));
  const first = ordered[0], latest = ordered.at(-1), flow = strategy.flowCoverage;
  const behind = !!flow && !!latest && BigInt(flow.toBlock)<BigInt(latest.blockNumber);
  return <section className="panel" aria-labelledby="strategy-coverage-title">
    <div className="panel-heading"><div><h2 id="strategy-coverage-title">Finance strategy coverage</h2><p>The retained public strategy baseline and newer verified on-chain measurements have their own coverage.</p></div><Link className="text-link" href="/finance?range=all&amp;interval=day">Open Finance analytics <ArrowUpRight size={14}/></Link></div>
    <div className="indexer-domains">
      <section className="indexer-domain" aria-label="Stock and yield coverage"><div className="indexer-domain-heading"><h3>Assets, shares & NAV · BSC</h3><span className="pill subtle">Public shared strategy</span></div><dl className="indexer-facts">
        <div><dt>Retained stock measurements</dt><dd>{number(ordered.length)}</dd></div>
        <div><dt>Earliest stock measurement</dt><dd>{date(first?.timestamp??null)}</dd></div>
        <div><dt>Latest stock measurement</dt><dd>{date(latest?.timestamp??null)}</dd></div>
        <div><dt>Latest measured block</dt><dd>{latest?number(latest.blockNumber):'Not measured'}</dd></div>
      </dl></section>
      <section className="indexer-domain" aria-label="Deposit and withdrawal coverage"><div className="indexer-domain-heading"><h3>Deposits, withdrawals & net flows</h3><span className={'pill '+(behind?'amber':'subtle')}>{!flow?.complete?'Partial history':behind?'History behind stock measurements':'Verified bounded history'}</span></div><dl className="indexer-facts">
        <div><dt>Retained flow events</dt><dd>{number(strategy.flows.length)}</dd></div>
        <div><dt>Flow history starts</dt><dd>{date(flow?.fromTime??null)}</dd></div>
        <div><dt>Flow history verified through</dt><dd>{date(flow?.toTime??null)}</dd></div>
        <div><dt>Latest verified flow block</dt><dd>{flow?number(flow.toBlock):'Not measured'}</dd></div>
      </dl>{flow&&<p className="small muted">Sources: {(flow.sourceUrls??[flow.sourceUrl]).map((url,index)=><span key={url}>{index>0?' · ':''}<a className="text-link" href={url} target="_blank" rel="noopener noreferrer">{new URL(url).hostname}</a></span>)}</p>}</section>
    </div>
    <div className="panel-footnote">Shared Unitas strategy measurements are separate from Primus batch operations. They do not reveal encrypted eU/eUSDT balances or establish Primus-only TVL.</div>
  </section>;
}

export function SourcesView({ snapshot, bsc, mode = "recorded_observations", indexerStatus = null }: { snapshot: ObservationSet; bsc: BscRequestIndex | null; indexerStatus?: PublicIndexerStatus | null } & ModeProps) {
  return <div className="page-content"><PageIntro eyebrow="TRUST STARTS WITH SCOPE" title="Sources & coverage" description="Inspect where observations came from, what was measured, and what remains outside this release.">{mode === "indexed_observations" && <RefreshObservations />}</PageIntro>{mode === "indexed_observations" && indexerStatus && <IndexerStatusPanel status={indexerStatus} />}<StrategyCoveragePanel strategy={snapshot.finance.strategy}/><div className="coverage-grid"><section className="coverage-card"><div className="coverage-card-title"><span className="chain-dot bsc" /><h2>Finance · BSC</h2></div><CoverageNote coverage={snapshot.finance.coverage} mode={mode} progress={indexerStatus?.domains.find(d=>d.domain==="finance")}/><p>{snapshot.finance.events.length} recognized events across {snapshot.finance.contracts.length} registered aggregators.</p><Provenance coverage={snapshot.finance.coverage} metric="Finance observations" formula="Public batch-event metadata projected through source-matched ABI definitions. Amounts, exchange rates and participant fields are excluded." /></section><section className="coverage-card"><div className="coverage-card-title"><span className="chain-dot base" /><h2>zkTLS Network · Base</h2></div><CoverageNote coverage={snapshot.network.coverage} mode={mode} progress={indexerStatus?.domains.find(d=>d.domain==="network")}/><p>{snapshot.network.events.length} recognized events from one registered task contract.</p><Provenance coverage={snapshot.network.coverage} metric="Network observations" formula="Requests, per-attestor reports and withdrawals are counted separately. Native states remain pinned samples; cryptographic verification was not run." /></section>{bsc && <section className="coverage-card">
      <div className="coverage-card-title"><span className="chain-dot bsc" /><h2>zkTLS requests · BSC</h2></div>
      <p>Finalized blocks {number(bsc.from.block)}–{number(bsc.to.block)}</p>
      <p>{date(bsc.from.time)} – {date(bsc.to.time)}</p>
      <p>Distinct task IDs from the official Primus task contract’s SubmitTask events.</p>
      <a className="text-link" href={`https://bscscan.com/address/${bsc.contract}#events`} target="_blank" rel="noopener noreferrer">Inspect BSC contract <ArrowUpRight size={14} /></a>
    </section>}</div><section className="panel"><div className="panel-heading"><div><h2>Source registry</h2><p>Original references for the covered observation set.</p></div><span className="pill subtle">Snapshot {snapshot.snapshotId.slice(0, 8)}</span></div><div className="source-registry">{snapshot.sources.map((source) => <a className="source-entry" href={source.url} target="_blank" rel="noopener noreferrer" key={source.id}><span className="source-type-icon"><Database size={17} /></span><div><strong>{source.label}</strong><span>{source.kind.replaceAll("_", " ")}</span><code>{source.url}</code></div><ArrowUpRight size={16} /></a>)}</div></section><div className="two-columns"><section className="panel explanation-panel"><CheckCircle2 size={22} /><h2>What the data establishes</h2><ul className="plain-list"><li>Recognized public events within specific block ranges.</li><li>Retained seed receipt checks and source implementation references.</li><li>{snapshot.finance.stateSamples.length} Finance and {snapshot.network.stateSamples.length} Network native-state samples, each pinned to its source block.</li><li>Source hashes and explicit, reproducible counting definitions.</li></ul></section><section className="panel explanation-panel"><TriangleAlert size={22} /><h2>What it does not establish</h2><ul className="plain-list"><li>Full history, all Primus users, or a global proof total.</li><li>Confidential TVL, private profit or individual holdings.</li><li>Current APY, future yield, or a guaranteed redemption ETA.</li><li>Independent consensus or cryptographic proof verification.</li></ul></section></div><div className="notice"><Clock3 size={18} /><p><strong>{mode === "indexed_observations" ? "Stored indexed observations." : "Recorded observations, not a live feed."}</strong> {mode === "indexed_observations" ? "Only completed, validated ranges advance this view. A failed range does not advance coverage, while completed validated ranges remain available. Chain inconsistencies can pause publication. A successful run does not establish a continuously running service." : "Re-importing this snapshot does not make its source measurements newer. New collection and continuous indexing will have their own freshness and recovery controls."}</p></div></div>;
}

export function TaskDetailView({ snapshot, taskId, mode = "recorded_observations" }: { snapshot: ObservationSet; taskId: string } & ModeProps) {
  const events = snapshot.network.events.filter((event) => event.taskId?.toLowerCase() === taskId.toLowerCase()).sort(compareEvents);
  const state = snapshot.network.stateSamples.find((sample) => sample.taskId.toLowerCase() === taskId.toLowerCase());
  return <div className="page-content"><Link className="back-link" href="/network">← Network observations</Link><PageIntro eyebrow="BASE · PRIMUS NETWORK TASK" title="Task evidence" description="A contract-scoped timeline of what was actually observed."><SaveButton item={{ id: `task:8453:${snapshot.network.taskContract}:${taskId}`, title: `Task ${shortHash(taskId)}`, href: taskHref(snapshot.network.taskContract, taskId), domain: "network" }} /></PageIntro><section className="panel identity-panel"><div><span className="field-label">TASK ID</span><code>{taskId}</code></div><CopyButton value={taskId} label="Copy task ID" /><div><span className="field-label">CONTRACT</span><a className="mono text-link" href={`https://basescan.org/address/${snapshot.network.taskContract}`} target="_blank" rel="noopener noreferrer">{shortHash(snapshot.network.taskContract, 10)} <ArrowUpRight size={13} /></a></div><div><span className="field-label">NATIVE STATE SAMPLE</span><span className={`event-status ${nativeTone(state?.nativeStatusCode)}`}><span />{state ? nativeNames[state.nativeStatusCode] : "Not queried"}</span></div></section><CoverageNote coverage={snapshot.network.coverage} mode={mode} /><div className="detail-columns"><section className="panel"><div className="panel-heading"><div><h2>Observed timeline</h2><p>Events ordered by source block.</p></div><GitBranch size={18} /></div><div className="timeline">{events.map((event) => <div className="timeline-item" key={event.id}><span className={`timeline-dot ${event.kind === "ReportResult" ? "purple" : ""}`} /><div><strong>{friendly[event.kind]}</strong><span>Block {number(event.blockNumber)} · {date(event.timestamp)}</span><a className="mono text-link" href={`https://basescan.org/tx/${event.transactionHash}`} target="_blank" rel="noopener noreferrer">{shortHash(event.transactionHash, 10)} <ArrowUpRight size={12} /></a></div></div>)}{state && <div className="timeline-item"><span className="timeline-dot" /><div><strong>Native {nativeNames[state.nativeStatusCode]} state observed</strong><span>Queried at block {number(state.asOfBlock)}. This is a state sample, not an exact transition timestamp.</span></div></div>}</div>{!events.some((event) => event.kind === "SubmitTask") && <div className="panel-footnote">Request creation was not observed in this window. It may precede the covered range.</div>}</section><section className="panel verification-panel"><Shield size={26} /><span className="eyebrow">ATTESTATION VERIFICATION</span><h2>No attestation checked</h2><p>A task's native outcome and a cryptographic attestation check are separate. No attestation was checked for this task. A supported attestation can be inspected separately in your browser.</p><dl><div><dt>Signature check</dt><dd>Not run</dd></div><div><dt>Context / recipient</dt><dd>Not run</dd></div><div><dt>Freshness policy</dt><dd>Not run</dd></div></dl><Link className="text-link" href="/developers/verify">Open local attestation inspector <ArrowRight size={14} /></Link></section></div></div>;
}

export function BatchDetailView({ snapshot, contract, batchId, mode = "recorded_observations" }: { snapshot: ObservationSet; contract: string; batchId: string } & ModeProps) {
  const batch = financeBatches(snapshot).find((value) => value.contractAddress.toLowerCase() === contract.toLowerCase() && value.batchId === batchId)!;
  const state = snapshot.finance.stateSamples.find((sample) => sample.contractAddress.toLowerCase() === contract.toLowerCase() && sample.batchId === batchId);
  const latency = snapshot.finance.latencySamples.find((sample) => sample.contractAddress.toLowerCase() === contract.toLowerCase() && sample.batchId === batchId)
    ?? observedFinanceBatchTimings(batch.events)[0];
  return <div className="page-content"><Link className="back-link" href={`/finance/vaults/${batch.routeId}`}>← {routeLabel(batch.routeId)} vault route</Link><PageIntro eyebrow={`BNB SMART CHAIN · ${batch.role.toUpperCase()} AGGREGATOR`} title={`Batch #${batchId}`} description="Public operational observations. No participant amounts or private positions are shown."><SaveButton item={{ id: `batch:56:${contract.toLowerCase()}:${batchId}`, title: `${routeLabel(batch.routeId)} batch #${batchId}`, href: batchHref(contract.toLowerCase(), batchId), domain: "finance" }} /></PageIntro><div className="metrics-grid three"><MetricCard label="Observed events" value={batch.events.length} note="This contract and batch only" icon={GitBranch} /><div className="metric-card"><div className="metric-label">Native state sample<CheckCircle2 size={16} /></div><div className="metric-word">{state ? ["Open", "Dispatched", "Finalized", "Canceled"][state.nativeStateCode] : "Not queried"}</div><div className="metric-note">{state ? `At block ${number(state.asOfBlock)}` : "Latest event is not a fresh state query"}</div></div><div className="metric-card"><div className="metric-label">Dispatch → finalization<Clock3 size={16} /></div><div className="metric-value">{latency ? number(latency.seconds) : "—"}{latency && <span>seconds</span>}</div><div className="metric-note">{latency ? "One public batch interval" : "Both source timestamps not established"}</div></div></div><CoverageNote coverage={snapshot.finance.coverage} mode={mode} /><section className="panel"><div className="panel-heading"><div><h2>Source-backed batch timeline</h2><p>Stages are observed events, not estimated progress.</p></div><a className="text-link" href={`https://bscscan.com/address/${contract}#code`} target="_blank" rel="noopener noreferrer">Aggregator source <ArrowUpRight size={14} /></a></div><div className="timeline">{batch.events.map((event) => <div className="timeline-item" key={event.id}><span className={`timeline-dot ${event.kind === "AggregateFinalized" ? "purple" : ""}`} /><div><strong>{friendly[event.kind]}</strong><span>Block {number(event.blockNumber)} · {date(event.timestamp)}</span><a className="mono text-link" href={`https://bscscan.com/tx/${event.transactionHash}`} target="_blank" rel="noopener noreferrer">{shortHash(event.transactionHash, 11)} <ArrowUpRight size={12} /></a></div></div>)}</div></section><div className="notice"><Info size={18} /><p><strong>Batch finalization is not individual claim completion.</strong> The interval shown excludes private request waiting and user claims. Check your own position in the official dApp.</p><a href="https://dapp.primuslabs.xyz/" target="_blank" rel="noopener noreferrer">Open Primus <ArrowUpRight size={13} /></a></div></div>;
}
