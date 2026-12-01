import { describe, expect, it } from 'vitest';
import { FinanceStrategySchema } from '@primusscope/api-schema';
import { getObservationSet } from './serving';
import { buildFinanceComparison, buildNetworkComparison } from './comparisons';
import retainedStrategy from '../../../data/strategy/unitas-history.json';
import { decimalUnits } from './strategy-analytics';

const source = await getObservationSet();
const networkTemplates = source.network.events;

function setCoverage(snapshot: typeof source, domain: 'network' | 'finance', from: string, to: string) {
  snapshot[domain].coverage.fromTime = from;
  snapshot[domain].coverage.toTime = to;
  snapshot[domain].coverage.completeForRegisteredContracts = true;
}

function addNetworkEvent(snapshot: typeof source, kind: string, timestamp: string) {
  const event = structuredClone(networkTemplates.find(candidate => candidate.kind === kind)!);
  event.id += `-comparison-${snapshot.network.events.length}`;
  event.timestamp = timestamp;
  snapshot.network.events.push(event);
}

describe('coverage-aware period comparisons', () => {
  it('keeps covered zero traffic distinct from missing history and undefined cohort statistics',()=>{
    const snapshot=structuredClone(source);setCoverage(snapshot,'network','2027-01-01T00:00:00.000Z','2027-03-10T12:00:00.000Z');snapshot.network.events=[];
    const data=buildNetworkComparison(snapshot,{range:'30d'});expect(data.status).toBe('available');
    for(const item of data.metrics){if(item.emptyValueLabel){expect(item.current).toBeNull();expect(item.previous).toBeNull();expect(item.delta).toBeNull();}else expect(item).toMatchObject({current:'0',previous:'0',delta:'0'});}
  });
  it('compares ten network metrics over full 30-day windows and excludes late reports from prior cohorts',()=>{
    const snapshot=structuredClone(source);
    setCoverage(snapshot,'network','2027-01-01T00:00:00.000Z','2027-03-10T12:00:00.000Z');
    snapshot.network.events=[];
    const push=(kind:'SubmitTask'|'ReportResult'|'WithdrawBalance',timestamp:string,task:number|null)=>{
      const index=snapshot.network.events.length,template=source.network.events[0]!;
      snapshot.network.events.push({...template,kind,timestamp,blockNumber:String(Date.parse(timestamp)),logIndex:'0',transactionHash:'0x'+index.toString(16).padStart(64,'0'),id:'network-qa-'+index,taskId:task===null?null:'0x'+task.toString(16).padStart(64,'0')});
    };
    for(const id of [1,2,3])push('SubmitTask','2027-01-20T10:00:00.000Z',id);
    push('ReportResult','2027-01-20T10:00:30.000Z',1);push('ReportResult','2027-01-20T10:01:00.000Z',1);push('ReportResult','2027-01-20T10:01:30.000Z',2);
    push('WithdrawBalance','2027-01-21T00:00:00.000Z',null);
    for(const id of [4,5,6,7])push('SubmitTask','2027-02-20T10:00:00.000Z',id);
    for(const [id,seconds]of [[4,10],[5,20],[6,40],[4,50]])push('ReportResult',`2027-02-20T10:00:${seconds!.toString().padStart(2,'0')}.000Z`,id!);
    push('ReportResult','2027-02-20T10:01:00.000Z',3); // prior request, after its window closed
    push('WithdrawBalance','2027-02-21T00:00:00.000Z',null);push('WithdrawBalance','2027-02-22T00:00:00.000Z',null);
    const result=buildNetworkComparison(snapshot,{range:'30d'}),byKey=Object.fromEntries(result.metrics.map(m=>[m.key,m]));
    expect(result.status).toBe('available');expect(result.metrics).toHaveLength(10);
    expect(byKey.SubmitTask).toMatchObject({current:'4',previous:'3',delta:'1'});
    expect(byKey.ReportResult).toMatchObject({current:'5',previous:'3',delta:'2'});
    expect(byKey.reportedRequests).toMatchObject({current:'3',previous:'2'});
    expect(byKey.unreportedRequests).toMatchObject({current:'1',previous:'1'});
    expect(byKey.reportCoverage).toMatchObject({current:'75',previous:'66.666667',delta:'8.333333',deltaUnit:'pp',percentChange:null});
    expect(byKey.reportsPerRequest).toMatchObject({current:'1',previous:'1'});
    expect(byKey.firstReportP50).toMatchObject({current:'20',previous:'30',delta:'-10',basis:'latency_distribution'});
    expect(byKey.reportCoverage).toMatchObject({basis:'request_cohort'});
    expect(byKey.firstReportP90).toMatchObject({current:'40',previous:'90',delta:'-50'});
    expect(byKey.WithdrawBalance).toMatchObject({current:'2',previous:'1'});expect(byKey.CallbackFailed).toMatchObject({current:'0',previous:'0',delta:'0'});
    snapshot.network.coverage.fromTime=new Date(Date.parse(result.previous.from!)+1000).toISOString();
    const incomplete=buildNetworkComparison(snapshot,{range:'30d'});
    expect(incomplete.status).toBe('unavailable');expect(incomplete.current.complete).toBe(true);expect(incomplete.previous.complete).toBe(false);
    expect(incomplete.metrics.every(m=>m.current!==null&&m.previous===null&&m.delta===null)).toBe(true);
  });
  it('uses adjacent equal inclusive periods and counts events at both boundaries', () => {
    const snapshot = structuredClone(source);
    setCoverage(snapshot, 'network', '2026-01-01T00:00:00.000Z', '2026-01-04T23:59:59.999Z');
    snapshot.network.events = [];
    addNetworkEvent(snapshot, 'SubmitTask', '2026-01-02T00:00:00.000Z');
    addNetworkEvent(snapshot, 'SubmitTask', '2026-01-02T23:59:59.999Z');
    addNetworkEvent(snapshot, 'SubmitTask', '2026-01-03T00:00:00.000Z');
    addNetworkEvent(snapshot, 'ReportResult', '2026-01-03T23:59:59.999Z');

    const result = buildNetworkComparison(snapshot, { range: 'custom', from: '2026-01-03', to: '2026-01-03' });
    expect(result.status).toBe('available');
    expect(result.current).toMatchObject({ from: '2026-01-03T00:00:00.000Z', to: '2026-01-03T23:59:59.999Z', complete: true });
    expect(result.previous).toMatchObject({ from: '2026-01-02T00:00:00.000Z', to: '2026-01-02T23:59:59.999Z', complete: true });
    expect(result.metrics.find(item => item.key === 'SubmitTask')).toMatchObject({ current: '1', previous: '2', delta: '-1', percentChange: -50 });
  });

  it('keeps observed current values when the previous period is uncovered and suppresses its delta', () => {
    const snapshot = structuredClone(source);
    setCoverage(snapshot, 'network', '2026-01-03T00:00:00.000Z', '2026-01-03T23:59:59.999Z');
    snapshot.network.events = [];
    addNetworkEvent(snapshot, 'SubmitTask', '2026-01-03T12:00:00.000Z');
    const result = buildNetworkComparison(snapshot, { range: 'custom', from: '2026-01-03', to: '2026-01-03' });
    expect(result.status).toBe('unavailable');
    expect(result.reason).toBe('INCOMPLETE_COVERAGE');
    expect(result.current.complete).toBe(true);
    expect(result.previous.complete).toBe(false);
    expect(result.previous.coveredFrom).toBeNull();
    expect(result.metrics.find(item => item.key === 'SubmitTask')).toMatchObject({ current: '1', previous: null, delta: null, percentChange: null });
  });

  it('preserves a covered zero and reports an undefined percentage for a zero baseline', () => {
    const snapshot = structuredClone(source);
    setCoverage(snapshot, 'network', '2026-01-01T00:00:00.000Z', '2026-01-04T23:59:59.999Z');
    snapshot.network.events = [];
    addNetworkEvent(snapshot, 'SubmitTask', '2026-01-03T12:00:00.000Z');
    const result = buildNetworkComparison(snapshot, { range: 'custom', from: '2026-01-03', to: '2026-01-03' });
    expect(result.metrics.find(item => item.key === 'ReportResult')).toMatchObject({ current: '0', previous: '0', delta: '0', percentChange: null });
  });

  it('marks all time unavailable and rejects missing timestamps or incomplete registered coverage', () => {
    const all = buildNetworkComparison(source, { range: 'all' });
    expect(all).toMatchObject({ status: 'unavailable', reason: 'NO_FIXED_PERIOD' });
    const missing = structuredClone(source);
    setCoverage(missing, 'network', '2026-01-01T00:00:00.000Z', '2026-01-04T23:59:59.999Z');
    missing.network.events[0]!.timestamp = null;
    expect(buildNetworkComparison(missing, { range: 'custom', from: '2026-01-03', to: '2026-01-03' }).reason).toBe('MISSING_TIMESTAMPS');
    const partial = structuredClone(missing);
    partial.network.events[0]!.timestamp = '2026-01-03T00:00:00.000Z';
    partial.network.coverage.completeForRegisteredContracts = false;
    expect(buildNetworkComparison(partial, { range: 'custom', from: '2026-01-03', to: '2026-01-03' }).reason).toBe('INCOMPLETE_COVERAGE');
  });

  it('uses the selected registered finance route for route-operation counts', () => {
    const snapshot = structuredClone(source);
    setCoverage(snapshot, 'finance', '2026-01-01T00:00:00.000Z', '2026-01-04T23:59:59.999Z');
    for (const event of snapshot.finance.events) event.timestamp = '2026-01-03T12:00:00.000Z';
    const routeId = snapshot.finance.contracts[0]!.routeId;
    const selected = buildFinanceComparison(snapshot, { range: 'custom', from: '2026-01-03', to: '2026-01-03', routeId });
    const all = buildFinanceComparison(snapshot, { range: 'custom', from: '2026-01-03', to: '2026-01-03' });
    const selectedCount = BigInt(selected.routeOperations.metrics[0]!.current!);
    const allCount = BigInt(all.routeOperations.metrics[0]!.current!);
    expect(selected.routeOperations.status).toBe('available');
    expect(selectedCount).toBeLessThanOrEqual(allCount);
    expect(selected.strategyFlows.current).toEqual(all.strategyFlows.current);
  });

  it('does not create a comparison when no fixed range is selected', () => {
    const result = buildFinanceComparison(source);
    expect(result.routeOperations.reason).toBe('NO_FIXED_PERIOD');
    expect(result.strategyFlows.reason).toBe('NO_FIXED_PERIOD');
    expect(result.strategyValue).toMatchObject({ status: 'unavailable', reason: 'NO_FIXED_PERIOD' });
    expect(result.strategyValue.metrics.every(item => item.current === null && item.previous === null && item.delta === null)).toBe(true);
  });

  it('compares shared strategy flows with exact large raw amounts and honors incoming flow coverage', () => {
    const snapshot = structuredClone(source);
    const strategy = structuredClone(FinanceStrategySchema.parse(retainedStrategy));
    const rawAmount = '9007199254740993123456789';
    const extra = structuredClone(strategy.flows[0]!);
    extra.logIndex = String(Math.max(...strategy.flows.map(flow => Number(flow.logIndex))) + 100);
    extra.blockNumber = strategy.flowCoverage!.toBlock;
    extra.timestamp = '2026-09-13T12:00:00.000Z';
    extra.kind = 'Deposit';
    extra.assetsRaw = rawAmount;
    strategy.flows.push(extra);
    snapshot.finance.strategy = strategy;

    const options = { range: 'custom' as const, from: '2026-09-13', to: '2026-09-13', routeId: 'a-route-with-no-effect-on-shared-flows' };
    const result = buildFinanceComparison(snapshot, options);
    const currentTotal = strategy.flows.filter(flow => flow.kind === 'Deposit' && flow.timestamp.startsWith('2026-09-13'))
      .reduce((total, flow) => total + BigInt(flow.assetsRaw), 0n);
    expect(result.strategyFlows.status).toBe('available');
    expect(result.strategyFlows.metrics[0]!.current).toBe(decimalUnits(String(currentTotal)));
    expect(BigInt(currentTotal)).toBeGreaterThan(BigInt(Number.MAX_SAFE_INTEGER));

    const incomplete = structuredClone(snapshot);
    incomplete.finance.strategy!.flowCoverage!.complete = false;
    const unavailable = buildFinanceComparison(incomplete, options).strategyFlows;
    expect(unavailable.status).toBe('unavailable');
    expect(unavailable.metrics.every(item => item.current === null && item.previous === null && item.delta === null)).toBe(true);
  });
});

describe('shared strategy period-end observations', () => {
  const options = { range: 'custom' as const, from: '2027-01-15', to: '2027-01-20' };
  const currentAssets = '9007199254740993123456789';
  const previousAssets = '8007199254740993123456788';
  const currentShares = '3007199254740993123456791';
  const previousShares = '3007199254740993123456789';

  function stockHistory() {
    const snapshot = structuredClone(source);
    const strategy = FinanceStrategySchema.parse(retainedStrategy);
    const template = strategy.samples.at(-1)!;
    snapshot.finance.strategy = {
      ...strategy,
      samples: [
        ['2026-12-15', '1000000000000000000', previousAssets, previousShares],
        ['2026-12-21', '1010000000000000000', previousAssets, previousShares],
        ['2027-01-07', '1010000000000000000', previousAssets, previousShares],
        ['2027-01-13', '1030000000000000000', previousAssets, previousShares],
        ['2027-01-14', '1020000000000000000', previousAssets, previousShares],
        ['2027-01-20', '1045000000000000000', currentAssets, currentShares],
        ['2027-01-21', '4000000000000000000', currentAssets, currentShares],
      ].map(([date, exchangeRateRaw, totalAssetsRaw, totalSupplyRaw], index) => ({
        ...template, blockNumber: String(BigInt(template.blockNumber) + BigInt(index + 1)),
        timestamp: date + 'T12:00:00.000Z', exchangeRateRaw: exchangeRateRaw!,
        totalAssetsRaw: totalAssetsRaw!, totalSupplyRaw: totalSupplyRaw!,
      })),
    };
    return snapshot;
  }

  it('compares exact stock values and independently anchored APY at each period end', () => {
    const result = buildFinanceComparison(stockHistory(), options).strategyValue;
    const metrics = Object.fromEntries(result.metrics.map(item => [item.key, item]));
    expect(result).toMatchObject({
      status: 'available', basis: 'end_observations',
      current: { to: '2027-01-20T23:59:59.999Z', measuredAt: '2027-01-20T12:00:00.000Z' },
      previous: { to: '2027-01-14T23:59:59.999Z', measuredAt: '2027-01-14T12:00:00.000Z' },
    });
    expect(metrics.assets).toMatchObject({
      current: decimalUnits(currentAssets), previous: decimalUnits(previousAssets),
      delta: decimalUnits(String(BigInt(currentAssets) - BigInt(previousAssets))),
    });
    expect(metrics.shares).toMatchObject({
      current: decimalUnits(currentShares), previous: decimalUnits(previousShares), delta: '0.000000000000000002',
    });
    expect(metrics.nav).toMatchObject({ current: '1.045', previous: '1.02', delta: '0.025' });
    const expected = (endingRate: number, anchor: number, days: number) => (Math.pow(endingRate / anchor, 365 / days) - 1) * 100;
    for (const [days, currentAnchor, previousAnchor] of [[7, 1.03, 1.01], [30, 1.01, 1]] as const) {
      const rate = metrics['apy' + days + 'd']!;
      expect(rate).toMatchObject({ unit: '%', deltaUnit: 'pp', percentChange: null });
      const current = expected(1.045, currentAnchor, days), previous = expected(1.02, previousAnchor, days);
      expect(Number(rate.current)).toBeCloseTo(current, 5);
      expect(Number(rate.previous)).toBeCloseTo(previous, 5);
      expect(Number(rate.delta)).toBeCloseTo(current - previous, 5);
    }
  });

  it('leaves an APY missing independently and rejects stale or future endpoint samples', () => {
    const snapshot = stockHistory();
    const samples = snapshot.finance.strategy!.samples;
    snapshot.finance.strategy!.samples = samples.filter(sample => !sample.timestamp.startsWith('2026-12-15'));
    const partial = buildFinanceComparison(snapshot, options).strategyValue;
    expect(partial.status).toBe('available');
    expect(partial.metrics.find(item => item.key === 'apy30d')).toMatchObject({ previous: null, delta: null });
    expect(partial.metrics.find(item => item.key === 'apy30d')!.current).not.toBeNull();

    samples.find(sample => sample.timestamp.startsWith('2027-01-20'))!.timestamp = '2027-01-18T00:00:00.000Z';
    const stale = buildFinanceComparison(snapshot, options).strategyValue;
    expect(stale).toMatchObject({ status: 'unavailable', reason: 'INCOMPLETE_COVERAGE', current: { measuredAt: null }, previous: { complete: true } });
    expect(stale.metrics.every(item => item.current === null && item.delta === null)).toBe(true);
  });
});
