import type { BscRequestIndex } from '@primusscope/storage/bsc-requests';
import { buildRequestCoverage } from '@primusscope/data';
import { buildFinanceAnalytics, buildNetworkAnalytics, buildStrategyAnalytics, buildFinanceOperationsComparison, buildStrategyComparison, buildNetworkComparison, type AnalyticsOptions } from '@primusscope/data';
import type { ObservationSet } from '@primusscope/api-schema';
import { AnalyticsChart, type ChartRow } from './analytics-chart';
import { routeLabel } from './data-ui';
import { RequestCoverage } from './request-coverage';
import { AnalyticsControls } from './analytics-controls';
import {PeriodComparison} from './period-comparison';
import {StrategyComparison} from './strategy-comparison';
import {NetworkComparison} from './network-comparison';
import {AnalyticsNavigation} from './analytics-navigation';
import { analyticsQueryString, analyticsViewTitle } from '../lib/analytics-query';

const C={u:'#ff9d73',usdt:'#a79cf4',green:'#53d9b5',blue:'#7bbcf9',red:'#f38b99',gold:'#edcd72'};
const count=(value:number)=>new Intl.NumberFormat('en-US').format(value);
const amount=(value:string|number|null|undefined,precision=2)=>value===null||value===undefined?'—':new Intl.NumberFormat('en-US',{maximumFractionDigits:precision,notation:Math.abs(Number(value))>=1e6?'compact':'standard'}).format(Number(value));
const percent=(value:number|null)=>value===null?'—':amount(value,2)+'%';
const seconds=(value:number|null)=>value===null?'—':value>=3600?amount(value/3600,1)+' h':value>=60?amount(value/60,1)+' min':amount(value,1)+' s';
const rows=(data:{at:string;[key:string]:string|number}[]):ChartRow[]=>data.map(row=>({...row,label:row.at}));
const total=(data:{[key:string]:string|number}[],key:string)=>data.reduce((sum,row)=>sum+Number(row[key]??0),0);
function Kpi({label,value,note}:{label:string;value:string;note:string}){return <div className="analytics-kpi"><span>{label}</span><strong>{value}</strong><p>{note}</p></div>;}
function comparisonPeriods(action:string,options:AnalyticsOptions,preservedFields:[string,string][]=[]){
  return ([['24h','Compare 24 hours'],['7d','Compare 7 days'],['30d','Compare 30 days']] as const).map(([range,label])=>{
    const params=new URLSearchParams(preservedFields);params.set('range',range);params.set('interval',options.interval??'day');
    return{label,href:action+'?'+params,active:options.range===range};
  });
}
function comparisonLabels(options:AnalyticsOptions){
  const duration=options.range==='24h'?'24 hours':options.range==='7d'?'7 days':options.range==='30d'?'30 days':null;
  return duration?{current:'Last '+duration,previous:'Prior '+duration}:{current:'Chosen dates',previous:'Prior equal period'};
}
function Toolbar({action,options,scope,preservedFields=[]}:{action:string;options:AnalyticsOptions;scope:string;preservedFields?:[string,string][]}){
  const params=new URLSearchParams(analyticsQueryString(options));
  for(const [key,value] of preservedFields)params.set(key,value);
  return <div className="analytics-toolbar"><div><span className="eyebrow">ANALYTICS DASHBOARD</span><h2>{scope}</h2></div><AnalyticsControls key={params.toString()} action={action} options={options} preservedFields={preservedFields} viewHref={action+'?'+params} viewTitle={scope+' · '+analyticsViewTitle(options)}/></div>;
}
function SelectionCoverage({title,complete,from,to,requestedFrom,requestedTo,empty=false}:{title:string;complete:boolean;from:string|null;to:string|null;requestedFrom:string;requestedTo:string;empty?:boolean}){
  const fmt=(value:string)=>value.replace('T',' ').replace(/\.\d{3}Z$/,' UTC');
  return <div className="analytics-coverage-card"><strong>{title}</strong><span className={'pill '+(complete&&!empty?'teal':'subtle')}>{empty?'No measured history':complete?'Selected period covered':'Partial history'}</span><p>Selected: {fmt(requestedFrom)} – {fmt(requestedTo)}</p><p>{empty||!from||!to?'No measured data in this selection.':`Measured: ${fmt(from)} – ${fmt(to)}`}</p><small>Boundary buckets show their exact covered times. Unscanned dates are not zero activity.</small></div>;
}

export function FinanceAnalyticsDashboard({ snapshot, options, action }: { snapshot: ObservationSet; options: AnalyticsOptions; action: string }) {
  const ops = buildFinanceAnalytics(snapshot, options);
  const comparison = buildFinanceOperationsComparison(snapshot, options, ops);
  const label = options.routeId ? routeLabel(options.routeId) : 'U / eU + USDT / eUSDT';
  const lifecycle = Object.entries(ops.lifecycle).map(([label, value]) => ({
    label: label === 'dispatched' ? 'Dispatched, no later finalization observed' : label, value,
  }));
  const opsSource = `${label} registered aggregators · BSC · ${ops.from.slice(0, 10)}–${ops.to.slice(0, 10)} UTC. ${!ops.hasCoverage ? 'No history in this selected period.' : ops.historyComplete ? 'Selected history is covered.' : 'Selected history is partially covered.'}`;
  const activityCount = (kind: string) => ops.hasCoverage ? count(total(ops.series, kind)) : '—';
  const aggregatorCount = (side: 'depositEventCount' | 'redeemEventCount') => ops.hasCoverage
    ? count(ops.routeActivity.reduce((sum, route) => sum + route[side], 0)) : '—';
  const timing = ops.dispatchToFinalized;
  return <AnalyticsNavigation><div className="analytics-dashboard" data-snapshot-id={snapshot.snapshotId}>
    <Toolbar action={action} options={options} scope={label + ' batch analytics'} />
    <div className="analytics-scope-note"><p>Dispatch sends a batch for processing. Finalization marks a completed batch. Cancellation stops a batch. All counts below use public BSC aggregator events.</p></div>
    <div className="analytics-kpis">
      <Kpi label="Deposit aggregator events" value={aggregatorCount('depositEventCount')} note="Selected period" />
      <Kpi label="Redeem aggregator events" value={aggregatorCount('redeemEventCount')} note="Selected period" />
      <Kpi label="Dispatched" value={activityCount('AggregateDispatched')} note="Events in the selected period" />
      <Kpi label="Finalized" value={activityCount('AggregateFinalized')} note="Events in the selected period" />
      <Kpi label="Canceled" value={activityCount('AggregateCanceled')} note="Events in the selected period" />
      <Kpi label="Time to finalize · median / p90"
        value={timing.count ? `${seconds(timing.p50Seconds)} / ${seconds(timing.p90Seconds)}` : 'No measured pairs'}
        note={`${count(timing.count)} batches with both events in the period`} />
    </div>
    <div className="analytics-coverage-grid">
      <SelectionCoverage title="Primus batch event coverage" complete={ops.historyComplete} from={ops.coveredFrom} to={ops.coveredTo}
        requestedFrom={ops.requestedFrom} requestedTo={ops.requestedTo} empty={!ops.hasCoverage} />
    </div>
    <PeriodComparison title="Primus operations · period comparison" data={comparison} snapshotId={snapshot.snapshotId} description="Compare dispatches, finalizations and cancellations with the preceding period to spot changes in public batch activity." periodLabels={comparisonLabels(options)} periodLinks={comparisonPeriods(action,options)} source={opsSource}/>

    <div className="analytics-grid">
      <AnalyticsChart title="Batch activity over time" description="Dispatch, finalization and cancellation events, bucketed in UTC." rows={rows(ops.series)} bucketCoverage={ops.bucketCoverage} series={[{key:'AggregateDispatched',label:'Dispatched',color:C.u},{key:'AggregateFinalized',label:'Finalized',color:C.green},{key:'AggregateCanceled',label:'Canceled',color:C.usdt}]} type="bar" source={opsSource}/>
      <AnalyticsChart title="Cumulative batch activity" description="Cumulative observed dispatch and finalization events within the selected period." rows={rows(ops.cumulative)} series={[{key:'AggregateDispatched',label:'Dispatched',color:C.u},{key:'AggregateFinalized',label:'Finalized',color:C.green}]} source={opsSource}/>
      <AnalyticsChart title={options.routeId ? `Deposit and redeem activity · ${label}` : "Deposit and redeem activity by route"} description="Public event counts grouped by deposit or redeem aggregator." rows={(ops.hasCoverage?ops.routeActivity:[]).map(row=>({...row,label:routeLabel(row.routeId)}))} series={[{key:'depositEventCount',label:'Deposit aggregator',color:C.u},{key:'redeemEventCount',label:'Redeem aggregator',color:C.usdt}]} type="bar" source={opsSource}/>
      <AnalyticsChart title="Latest observed batch lifecycle" description="Last recognized lifecycle event for each contract-scoped batch across the covered history." rows={ops.hasCoverage?lifecycle:[]} series={[{key:'value',label:'Batches',color:C.blue}]} type="bar" unit="batches" source="Observed events only. Dispatched without an observed later finalization is not an authoritative pending balance or queue state."/>
    </div>
  </div></AnalyticsNavigation>;
}

export function UnitasAnalyticsDashboard({ snapshot, options }: { snapshot: ObservationSet; options: AnalyticsOptions }) {
  const action = '/finance/unitas';
  const strategy = buildStrategyAnalytics(snapshot, options);
  const comparison = buildStrategyComparison(snapshot, options, strategy);
  const latest = strategy.latest;
  const economicSource = `Unitas sUSDu · BSC · block-pinned public pool. Source as of ${strategy.sourceAsOf?.replace('T', ' ').replace('.000Z', ' UTC') ?? 'unavailable'}.`;
  const flowSource = strategy.flowCoverage?.complete
    ? `Unitas ERC-4626 deposit and withdrawal amounts · ${strategy.flowCoverage.fromTime.slice(0, 10)}–${strategy.flowCoverage.toTime.slice(0, 10)} UTC. Sources ${
        (strategy.flowCoverage.sourceUrls ?? [strategy.flowCoverage.sourceUrl]).map(url => new URL(url).hostname).join(', ')}.`
    : 'Flow charts show the dates covered by the public strategy scan.';
  const flowHistoryBehind = !!strategy.sourceAsOf && !!strategy.flowCoverage
    && Date.parse(strategy.sourceAsOf) > Date.parse(strategy.flowCoverage.toTime);
  return <AnalyticsNavigation><div className="analytics-dashboard" data-snapshot-id={snapshot.snapshotId}>
    <Toolbar action={action} options={options} scope="Unitas strategy analytics" />
    {flowHistoryBehind&&<div className="notice" role="status"><p><strong>Flow history is behind vault measurements.</strong> Deposits, withdrawals and net flows are verified through {strategy.flowCoverage!.toTime.replace('T',' ').replace(/\.\d{3}Z$/,' UTC')}. Assets, shares and NAV are measured through {strategy.sourceAsOf!.replace('T',' ').replace(/\.\d{3}Z$/,' UTC')}. The remaining flow period is unavailable; earlier verified flows remain visible.</p></div>}
    <div className="analytics-coverage-grid">
      <SelectionCoverage title="Stock / NAV history" complete={strategy.sampleHistoryComplete} from={strategy.coveredFrom} to={strategy.coveredTo} requestedFrom={strategy.requestedFrom} requestedTo={strategy.requestedTo} empty={!strategy.points.length}/>
      <SelectionCoverage title="Deposits / withdrawals / net flows" complete={strategy.flowHistoryComplete} from={strategy.flowSelection?.hasCoverage?strategy.flowSelection.from:null} to={strategy.flowSelection?.hasCoverage?strategy.flowSelection.to:null} requestedFrom={strategy.requestedFrom} requestedTo={strategy.requestedTo} empty={!strategy.flows.length}/>
    </div>
    <StrategyComparison flows={comparison.strategyFlows} stock={comparison.strategyValue} snapshotId={snapshot.snapshotId} periodLabels={comparisonLabels(options)} periodLinks={comparisonPeriods(action,options)}/>
    {strategy.sampleGaps.length>0&&<div className="notice"><p><strong>Stock history has observation gaps.</strong> Missing dates remain gaps in the charts; new measurements do not fill earlier missing days.</p></div>}<div className="analytics-section-heading"><h2>Public strategy · assets, shares & yield</h2><a className="text-link" href={`https://bscscan.com/address/${strategy.vaultAddress}#code`} target="_blank" rel="noopener noreferrer">StakedUSDu source ↗</a></div>
    <div className="analytics-kpis financial-kpis"><Kpi label="Pool assets · TVL" value={latest?amount(latest.assets)+' USDu':'—'} note="totalAssets · unvested rewards excluded"/><Kpi label="Vault share supply" value={latest?amount(latest.shares)+' sUSDu':'—'} note="Public sUSDu pool shares"/><Kpi label="NAV per vault share" value={latest?amount(latest.nav,6):'—'} note="USDu per sUSDu · on-chain exchange price"/><Kpi label="APY · 7D" value={percent(latest?.apy7d??null)} note="Annualized NAV growth · actual elapsed time"/><Kpi label="APY · 30D" value={percent(latest?.apy30d??null)} note="Annualized NAV growth · excludes route incentives"/></div>
    <div className="analytics-grid">
      <AnalyticsChart title="APY · 7D and 30D" presentation="yield" description="Annualized NAV growth over 7 and 30 days. Tap or hover to compare measured yields over time." rows={strategy.points} maxGapHours={36} series={[{key:'apy7d',label:'7D APY',color:C.u},{key:'apy30d',label:'30D APY',color:C.usdt}]} unit="%" precision={2} startAtZero={false} source="100 × ((NAV now / NAV anchor)^(365 × 86400 / actual elapsed seconds) − 1). Not a guarantee of future yield or private user return."/>
      <AnalyticsChart title="TVL · underlying strategy" description="Public USDu assets backing the shared pool’s sUSDu shares." rows={strategy.points} maxGapHours={36} series={[{key:'assets',label:'Shared staked assets',color:C.u}]} unit="USDu" precision={2} source={economicSource}/>
      <AnalyticsChart title="Total supply · vault shares" description="Changes in the public sUSDu share supply help distinguish capital flows from NAV growth." rows={strategy.points} maxGapHours={36} series={[{key:'shares',label:'sUSDu shares',color:C.usdt}]} unit="sUSDu" precision={2} source={economicSource}/>
      <AnalyticsChart title="NAV / exchange price" description="Value of one underlying share, measured directly at each source block." rows={strategy.points} maxGapHours={36} series={[{key:'nav',label:'USDu / sUSDu',color:C.green}]} unit="USDu/share" precision={6} startAtZero={false} source={economicSource}/>
      <AnalyticsChart title="Net flows · underlying strategy" description="Public vault deposits minus withdrawals. Positive bars indicate net capital entering this shared pool." rows={strategy.flows} bucketCoverage={strategy.flowSelection?.bucketCoverage} series={[{key:'netFlows',label:'Net flow',color:C.u}]} type="bar" unit="USDu" precision={2} source={flowSource}/>
      <AnalyticsChart title="Deposits & withdrawals · underlying strategy" description="ERC-4626 asset amounts, with participants excluded from this dataset." rows={strategy.flows} bucketCoverage={strategy.flowSelection?.bucketCoverage} series={[{key:'deposits',label:'Deposits',color:C.u},{key:'withdrawals',label:'Withdrawals',color:C.usdt}]} type="bar" unit="USDu" precision={2} source={flowSource}/>
    </div>
  </div></AnalyticsNavigation>;
}

export function NetworkAnalyticsDashboard({snapshot,bsc,options,preservedFields=[]}:{snapshot:ObservationSet;bsc:BscRequestIndex|null;options:AnalyticsOptions;preservedFields?:[string,string][]}){
  const data=buildNetworkAnalytics(snapshot,options),cohort=data.requestCohort,latency=data.firstReportLatency;
  const source=`Registered Primus Network task contract · Base · ${data.from.replace('T',' ').slice(0,16)}–${data.to.replace('T',' ').slice(0,16)} UTC. ${!data.hasCoverage?'No history in this selected period.':data.historyComplete?'Selected history is covered.':'Selected history is only partially covered.'}`;
  const hourCounts=data.hasCoverage?Array.from({length:24},(_,hour)=>({label:String(hour).padStart(2,'0')+':00',events:data.utcHourActivity.filter(row=>Number(row.hour.slice(11,13))===hour).reduce((sum,row)=>sum+row.eventCount,0)})):[];
  return <AnalyticsNavigation><div className="analytics-dashboard" data-snapshot-id={snapshot.snapshotId}><Toolbar action="/network" options={options} scope="zkTLS Network analytics" preservedFields={preservedFields}/>
    <div className="analytics-scope-note"><strong>Traffic, response coverage and observed latency.</strong><p>Request cohorts and attestor reports are measured separately. A report is not a native SUCCESS state or a cryptographic proof check. Time series use block timestamps; {data.missingTimestampCount} untimed events are excluded.</p></div>
    <RequestCoverage data={buildRequestCoverage(snapshot.network, bsc, {from:data.requestedFrom, to:data.requestedTo})}
      period={analyticsViewTitle(options)} />
    <div className="section-heading"><h2>Base activity and reports</h2></div>
    <div className="analytics-coverage-grid"><SelectionCoverage title="Network event history" complete={data.historyComplete} from={data.coveredFrom} to={data.coveredTo} requestedFrom={data.requestedFrom} requestedTo={data.requestedTo} empty={!data.hasCoverage}/></div>
    <NetworkComparison data={buildNetworkComparison(snapshot,options)} snapshotId={snapshot.snapshotId} periodLabels={comparisonLabels(options)} periodLinks={comparisonPeriods('/network',options,preservedFields)}/>
    <div className="analytics-kpis"><Kpi label="Attestor reports" value={data.hasCoverage?count(total(data.series,'ReportResult')):'—'} note="Per-attestor ReportResult events"/><Kpi label="Requests with a later report" value={cohort.reportObservedRate===null?'—':percent(cohort.reportObservedRate*100)} note={`${cohort.requestsWithSubsequentReport} of ${cohort.requestCount} observed request-cohort tasks`}/><Kpi label="First report · median / p90" value={seconds(latency.p50Seconds)+' / '+seconds(latency.p90Seconds)} note={`${latency.count} matched request/report pairs`}/></div>
    <div className="analytics-grid">
      <AnalyticsChart title="Requests & reports over time" description="UTC traffic separates request creation from individual attestor responses." rows={rows(data.series)} bucketCoverage={data.bucketCoverage} series={[{key:'SubmitTask',label:'Requests',color:C.u},{key:'ReportResult',label:'Attestor reports',color:C.usdt}]} type="bar" source={source}/>
      <AnalyticsChart title="Cumulative network activity" description="Cumulative observed requests and reports inside the selected period." rows={rows(data.cumulative)} series={[{key:'SubmitTask',label:'Requests',color:C.u},{key:'ReportResult',label:'Reports',color:C.usdt}]} source={source}/>
      <AnalyticsChart title="Request cohort · report coverage" description="Requests created in the selected window with at least one later report observed by its end." rows={data.hasCoverage?[{label:'Later report observed',tasks:cohort.requestsWithSubsequentReport},{label:'No later report observed',tasks:cohort.requestCount-cohort.requestsWithSubsequentReport}]:[]} series={[{key:'tasks',label:'Requested tasks',color:C.green}]} type="bar" unit="tasks" source="Observation coverage, not success rate. Later reports may still arrive; a request without an observed report is not an established failure."/>
      <AnalyticsChart title="Request → first report latency" description={`Observed intervals, not completion time. Median ${seconds(latency.p50Seconds)} · p90 ${seconds(latency.p90Seconds)}.`} rows={(data.hasCoverage?latency.buckets:[]).map(row=>({label:row.range,count:row.count}))} series={[{key:'count',label:'Matched requests',color:C.blue}]} type="bar" unit="requests" source="First canonical subsequent ReportResult block timestamp minus SubmitTask timestamp. Missing request/report pairs are excluded, not assigned zero."/>
      <AnalyticsChart title="Attestor report count per request" description="Response distribution for the selected request cohort, including requests with no observed report." rows={data.reportCountDistribution.map(row=>({label:String(row.reportCount)+' reports',requests:row.requestCount}))} series={[{key:'requests',label:'Requested tasks',color:C.usdt}]} type="bar" unit="tasks" source="Report event count, not the number of independent proofs or a settlement quorum verdict."/>
      <AnalyticsChart title="Withdrawals & callback failures" description="Protocol withdrawal and callback-failure events in the selected time window." rows={rows(data.series)} bucketCoverage={data.bucketCoverage} series={[{key:'WithdrawBalance',label:'Withdrawals',color:C.gold},{key:'CallbackFailed',label:'Callback failures',color:C.red}]} type="bar" source={source}/>
      <AnalyticsChart title="Activity by UTC hour" description="Time-of-day activity aggregated across the selected days." rows={hourCounts} series={[{key:'events',label:'Network events',color:C.green}]} type="bar" source={source}/>
    </div>
  </div></AnalyticsNavigation>;
}
