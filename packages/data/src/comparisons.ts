import type { FinanceEvent, FinanceStrategy, NetworkEvent, ObservationSet } from '@primusscope/api-schema';
import { buildFinanceAnalytics, buildNetworkAnalytics, networkCohortStats, type AnalyticsOptions } from './analytics';
import { buildStrategyAnalytics, combinedStrategy, decimalUnits, MAX_STOCK_SAMPLE_GAP_MS, strategyApy } from './strategy-analytics';

export type ComparisonUnavailableReason = 'NO_FIXED_PERIOD' | 'INCOMPLETE_COVERAGE' | 'MISSING_TIMESTAMPS';
export type ComparisonMetric = {
  key: string;
  label: string;
  unit: string;
  current: string | null;
  previous: string | null;
  delta: string | null;
  deltaUnit?: 'pp';
  percentChange: number | null;
  emptyValueLabel?: 'No requests' | 'No matched reports';
  basis?: 'request_cohort' | 'latency_distribution';
};
export type ComparisonWindow = {
  from: string | null;
  to: string | null;
  coveredFrom: string | null;
  coveredTo: string | null;
  measuredAt?: string | null;
  complete: boolean;
};
export type ComparisonGroup = {
  status: 'available' | 'unavailable';
  reason: ComparisonUnavailableReason | null;
  basis?: 'end_observations';
  current: ComparisonWindow;
  previous: ComparisonWindow;
  metrics: ComparisonMetric[];
};

const NO_BOUNDS: ComparisonWindow = { from: null, to: null, coveredFrom: null, coveredTo: null, complete: false };
const ms = (value: string | null) => value === null ? null : Date.parse(value);

function fixedPeriod(options: AnalyticsOptions): boolean {
  return options.range !== undefined && options.range !== 'all';
}

function makeWindow(from: string | null, to: string | null, coverageFrom: string | null, coverageTo: string,
  sourceComplete: boolean, hasMissingTimestamps: boolean): ComparisonWindow {
  if (from === null || to === null) return { ...NO_BOUNDS };
  const start = Date.parse(from), end = Date.parse(to);
  const coveredStart = coverageFrom === null ? null : Date.parse(coverageFrom);
  const coveredEnd = Date.parse(coverageTo);
  const intersects = coveredStart !== null && start <= coveredEnd && end >= coveredStart;
  const coveredFrom = intersects ? new Date(Math.max(start, coveredStart!)).toISOString() : null;
  const coveredTo = intersects ? new Date(Math.min(end, coveredEnd)).toISOString() : null;
  return { from, to, coveredFrom, coveredTo,
    complete: sourceComplete && !hasMissingTimestamps && coveredStart !== null && start >= coveredStart && end <= coveredEnd };
}

function windows(from: string | null, to: string | null, coverageFrom: string | null, coverageTo: string,
  sourceComplete: boolean, hasMissingTimestamps: boolean, canCompare: boolean) {
  if (from === null || to === null || !canCompare) return { current: { ...NO_BOUNDS }, previous: { ...NO_BOUNDS } };
  const currentFrom = Date.parse(from), currentTo = Date.parse(to);
  const duration = currentTo - currentFrom + 1;
  const previousTo = currentFrom - 1;
  const previousFrom = previousTo - duration + 1;
  return {
    current: makeWindow(from, to, coverageFrom, coverageTo, sourceComplete, hasMissingTimestamps),
    previous: makeWindow(new Date(previousFrom).toISOString(), new Date(previousTo).toISOString(),
      coverageFrom, coverageTo, sourceComplete, hasMissingTimestamps),
  };
}

function metric(key: string, label: string, unit: string, currentValue: bigint | null,
  previousValue: bigint | null, currentComplete: boolean, previousComplete: boolean,
  format: (value: bigint) => string = String): ComparisonMetric {
  const current = currentComplete && currentValue !== null ? currentValue : null;
  const previous = previousComplete && previousValue !== null ? previousValue : null;
  const delta = current !== null && previous !== null ? current - previous : null;
  let percentChange: number | null = null;
  if (delta !== null && previous !== null && previous !== 0n) {
    const percent = Number(delta) / Number(previous < 0n ? -previous : previous) * 100;
    if (Number.isFinite(percent)) percentChange = percent;
  }
  return { key, label, unit, current: current === null ? null : format(current), previous: previous === null ? null : format(previous),
    delta: delta === null ? null : format(delta), percentChange };
}

function group(current: ComparisonWindow, previous: ComparisonWindow, metrics: ComparisonMetric[],
  fixed: boolean, sourceComplete: boolean, hasMissingTimestamps: boolean): ComparisonGroup {
  const available = fixed && current.complete && previous.complete;
  const reason: ComparisonUnavailableReason | null = !fixed ? 'NO_FIXED_PERIOD'
    : hasMissingTimestamps ? 'MISSING_TIMESTAMPS'
    : !sourceComplete || !current.complete || !previous.complete ? 'INCOMPLETE_COVERAGE' : null;
  return { status: available ? 'available' : 'unavailable', reason, current, previous, metrics };
}

function countEvents(events: Array<FinanceEvent | NetworkEvent>, from: string | null, to: string | null, kind: string): bigint | null {
  if (from === null || to === null) return null;
  const low = Date.parse(from), high = Date.parse(to);
  return BigInt(events.filter(event => event.kind === kind && event.timestamp !== null
    && Date.parse(event.timestamp) >= low && Date.parse(event.timestamp) <= high).length);
}

function sumFlows(strategy: ReturnType<typeof combinedStrategy>, from: string | null, to: string | null, kind: 'Deposit' | 'Withdraw'): bigint | null {
  if (from === null || to === null) return null;
  const low = Date.parse(from), high = Date.parse(to);
  return strategy.flows.filter(flow => flow.kind === kind && Date.parse(flow.timestamp) >= low && Date.parse(flow.timestamp) <= high)
    .reduce((total, flow) => total + BigInt(flow.assetsRaw), 0n);
}

function stockAtPeriodEnd(samples: FinanceStrategy['samples'], bounds: ComparisonWindow) {
  const from = ms(bounds.from), to = ms(bounds.to);
  const index = from === null || to === null ? -1 : samples.findLastIndex(sample => {
    const time = Date.parse(sample.timestamp);
    return time >= from && time <= to && to - time <= MAX_STOCK_SAMPLE_GAP_MS;
  });
  const sample = samples[index];
  const measuredAt = sample?.timestamp ?? null;
  return {
    sample,
    index,
    window: { ...bounds, coveredFrom: measuredAt, coveredTo: measuredAt, measuredAt, complete: !!sample },
  };
}

function compareStrategyStock(samples: FinanceStrategy['samples'], from: string, to: string, fixed: boolean, anchors: FinanceStrategy['samples'] = []): ComparisonGroup {
  const bounds = windows(from, to, null, to, false, false, fixed);
  const current = stockAtPeriodEnd(samples, bounds.current);
  const previous = stockAtPeriodEnd(samples, bounds.previous);
  const stock = [
    ['assets', 'Total assets (TVL)', 'USDu', 'totalAssetsRaw'],
    ['shares', 'Share supply', 'sUSDu', 'totalSupplyRaw'],
    ['nav', 'NAV per share', 'USDu / sUSDu', 'exchangeRateRaw'],
  ] as const;
  const metrics = stock.map(([key, label, unit, field]) => metric(key, label, unit,
    current.sample ? BigInt(current.sample[field]) : null, previous.sample ? BigInt(previous.sample[field]) : null,
    current.window.complete, previous.window.complete, value => decimalUnits(String(value))));

  const apyDecimals = 6;
  function scaledApy(index: number, days: number) {
    const value = index < 0 ? null : strategyApy(samples, index, days, anchors);
    if (value === null) return null;
    const scaled = Math.round(value * 10 ** apyDecimals);
    return Number.isFinite(scaled) ? BigInt(scaled) : null;
  }
  for (const days of [7, 30]) {
    const rate = metric('apy' + days + 'd', days + 'D APY', '%',
      scaledApy(current.index, days), scaledApy(previous.index, days),
      current.window.complete, previous.window.complete, value => decimalUnits(String(value), apyDecimals));
    metrics.push({ ...rate, deltaUnit: 'pp', percentChange: null });
  }
  return { ...group(current.window, previous.window, metrics, fixed, true, false), basis: 'end_observations' };
}

export function buildNetworkComparison(snapshot: ObservationSet, options: AnalyticsOptions = {}) {
  const analytics = buildNetworkAnalytics(snapshot, options);
  const coverage = snapshot.network.coverage;
  const relevant = snapshot.network.events;
  const fixed = fixedPeriod(options);
  const pair = windows(analytics.requestedFrom, analytics.requestedTo, coverage.fromTime, coverage.toTime,
    coverage.completeForRegisteredContracts, relevant.some(event => event.timestamp === null), fixed);
  const kinds = [
    ['SubmitTask', 'Requests'], ['ReportResult', 'Attestor reports'],
    ['WithdrawBalance', 'Withdrawal events'], ['CallbackFailed', 'Callback failures'],
  ] as const;
  const metrics = kinds.map(([kind, label]) => metric(kind, label, 'events',
    countEvents(relevant, pair.current.from, pair.current.to, kind),
    countEvents(relevant, pair.previous.from, pair.previous.to, kind), pair.current.complete, pair.previous.complete));
  const cohort=(bounds:ComparisonWindow)=>bounds.from===null||bounds.to===null?null:networkCohortStats(relevant,Date.parse(bounds.from),Date.parse(bounds.to));
  const current=cohort(pair.current),previous=cohort(pair.previous);
  const derived=[
    ['reportedRequests','Requests with a report','requests',(s:NonNullable<typeof current>)=>s.requestCohort.requestsWithSubsequentReport],
    ['unreportedRequests','Requests without a report','requests',(s:NonNullable<typeof current>)=>s.requestCohort.requestsWithoutSubsequentReport],
    ['reportCoverage','Request report coverage','%',(s:NonNullable<typeof current>)=>s.requestCohort.reportObservedRate===null?null:s.requestCohort.reportObservedRate*100],
    ['reportsPerRequest','Matched reports per request','reports / request',(s:NonNullable<typeof current>)=>s.requestCohort.reportsPerRequest],
    ['firstReportP50','First report · median','seconds',(s:NonNullable<typeof current>)=>s.firstReportLatency.p50Seconds],
    ['firstReportP90','First report · p90','seconds',(s:NonNullable<typeof current>)=>s.firstReportLatency.p90Seconds],
  ] as const;
  const scaled=(value:number|null)=>value===null?null:BigInt(Math.round(value*1e6));
  for(const [key,label,unit,get]of derived){
    const item=metric(key,label,unit,scaled(current?get(current):null),scaled(previous?get(previous):null),pair.current.complete,pair.previous.complete,value=>decimalUnits(String(value),6));
    const labeled={...item,basis:key.startsWith('firstReport')?'latency_distribution' as const:'request_cohort' as const,...(key.startsWith('firstReport')?{emptyValueLabel:'No matched reports' as const}:['reportCoverage','reportsPerRequest'].includes(key)?{emptyValueLabel:'No requests' as const}:{})};
    metrics.push(key==='reportCoverage'?{...labeled,deltaUnit:'pp',percentChange:null}:labeled);
  }
  return group(pair.current, pair.previous, metrics, fixed, coverage.completeForRegisteredContracts,
    relevant.some(event => event.timestamp === null));
}

export function buildFinanceOperationsComparison(snapshot: ObservationSet, options: AnalyticsOptions = {},
  finance = buildFinanceAnalytics(snapshot, options),
) {
  const financeCoverage = snapshot.finance.coverage;
  const contracts = snapshot.finance.contracts.filter(contract => options.routeId === undefined || contract.routeId === options.routeId);
  const addresses = new Set(contracts.map(contract => contract.address.toLowerCase()));
  const routeEvents = snapshot.finance.events.filter(event => addresses.has(event.contractAddress.toLowerCase()));
  const fixed = fixedPeriod(options);
  const routePair = windows(finance.requestedFrom, finance.requestedTo, financeCoverage.fromTime, financeCoverage.toTime,
    financeCoverage.completeForRegisteredContracts, routeEvents.some(event => event.timestamp === null), fixed);
  const routeKinds = [
    ['AggregateDispatched', 'Dispatched aggregates'], ['AggregateFinalized', 'Finalized aggregates'],
    ['AggregateCanceled', 'Canceled aggregates'],
  ] as const;
  const routeMetrics = routeKinds.map(([kind, label]) => metric(kind, label, 'events',
    countEvents(routeEvents, routePair.current.from, routePair.current.to, kind),
    countEvents(routeEvents, routePair.previous.from, routePair.previous.to, kind),
    routePair.current.complete, routePair.previous.complete));
  return group(routePair.current, routePair.previous, routeMetrics, fixed,
    financeCoverage.completeForRegisteredContracts, routeEvents.some(event => event.timestamp === null));
}

export function buildStrategyComparison(snapshot: ObservationSet, options: AnalyticsOptions = {},
  strategyAnalytics = buildStrategyAnalytics(snapshot, options),
) {
  const fixed = fixedPeriod(options);
  const strategy = combinedStrategy(snapshot);
  const flowCoverage = strategy.flowCoverage;
  const strategyHasMissing = strategy.flows.some(flow => flow.timestamp === null);
  const flowPair = windows(strategyAnalytics.requestedFrom, strategyAnalytics.requestedTo,
    flowCoverage?.fromTime ?? null, flowCoverage?.toTime ?? strategyAnalytics.requestedTo,
    flowCoverage?.complete ?? false, strategyHasMissing, fixed);
  const deposits = (from: string | null, to: string | null) => sumFlows(strategy, from, to, 'Deposit');
  const withdrawals = (from: string | null, to: string | null) => sumFlows(strategy, from, to, 'Withdraw');
  const currentDeposits = deposits(flowPair.current.from, flowPair.current.to);
  const previousDeposits = deposits(flowPair.previous.from, flowPair.previous.to);
  const currentWithdrawals = withdrawals(flowPair.current.from, flowPair.current.to);
  const previousWithdrawals = withdrawals(flowPair.previous.from, flowPair.previous.to);
  const flowMetrics = [
    metric('deposits', 'Deposits', 'USDu', currentDeposits, previousDeposits,
      flowPair.current.complete, flowPair.previous.complete, value => decimalUnits(String(value))),
    metric('withdrawals', 'Withdrawals', 'USDu', currentWithdrawals, previousWithdrawals,
      flowPair.current.complete, flowPair.previous.complete, value => decimalUnits(String(value))),
    metric('netFlows', 'Net flow', 'USDu', currentDeposits === null || currentWithdrawals === null ? null : currentDeposits - currentWithdrawals,
      previousDeposits === null || previousWithdrawals === null ? null : previousDeposits - previousWithdrawals,
      flowPair.current.complete, flowPair.previous.complete, value => decimalUnits(String(value))),
  ];
  const strategyFlows = group(flowPair.current, flowPair.previous, flowMetrics, fixed,
    flowCoverage?.complete ?? false, strategyHasMissing);
  const strategyValue = compareStrategyStock(strategy.samples, strategyAnalytics.requestedFrom, strategyAnalytics.requestedTo, fixed, strategy.apyAnchors);
  return { strategyFlows, strategyValue };
}

export function buildFinanceComparison(snapshot: ObservationSet, options: AnalyticsOptions = {}) {
  return {
    routeOperations: buildFinanceOperationsComparison(snapshot, options),
    ...buildStrategyComparison(snapshot, options),
  };
}
