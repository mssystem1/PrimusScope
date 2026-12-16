import AxeBuilder from '@axe-core/playwright';
import {expect,test} from '@playwright/test';
import {parseCsv} from './csv';
import {assertProductionComparisonCsv} from './production-comparison';
import canary from '../../data/quality/network-history-canary.json' with {type:'json'};

// Production history readiness is a separate contract from fixture rendering.
for(const range of ['7d','30d'])test(`production network ${range} compares two complete periods and ten reconciled metrics`,async({page,request},testInfo)=>{
  test.setTimeout(120000);
  const response=await request.get(`/api/v1/network/analytics?range=${range}&interval=day`);
  expect(response.status()).toBe(200);const body=await response.json(),data=body.comparison;
  if (range === '7d') {
    const overviewResponse = await request.get('/api/v1/overview');
    expect(overviewResponse.status()).toBe(200);
    const overview = await overviewResponse.json();
    const indexed = overview.requestCoverage;
    expect(indexed.base.count).toBe(overview.network.requestCount);
    expect(indexed.indexedTotal).toBe(indexed.base.count + indexed.bsc.count);
    await page.goto('/');
    const panel = page.getByRole('region', { name: 'zkTLS requests by chain' });
    const rows = panel.locator('.request-coverage-chain dd');
    await expect(rows.first()).toHaveText(/^[0-9,]+$/);
    await expect(rows.last()).toHaveText(/^[0-9,]+$/);
    const displayedCounts = (await rows.allTextContents()).map(value => Number(value.replaceAll(',', '')));
    expect(displayedCounts[0]).toBeGreaterThan(indexed.combined.baseCount);
    await expect(panel.locator('.request-coverage-total dd')).toHaveText(
      displayedCounts.reduce((sum, value) => sum + value, 0).toLocaleString('en-US'),
    );
  }
  const requests = body.requestCoverage;
  expect(requests.bsc.chainId).toBe(56);
  expect(requests.base.chainId).toBe(8453);
  expect(requests.bsc.blocks).toBeTruthy();
  expect(requests.combined).toBeTruthy();
  expect(requests.combined.count).toBe(requests.combined.baseCount + requests.combined.bscCount);
  expect(requests.combined.window.from).toBe(requests.selection.from);
  expect(Date.parse(requests.combined.window.to)).toBeLessThanOrEqual(Date.parse(requests.selection.to));
  expect(Date.parse(requests.combined.window.to)).toBeGreaterThan(Date.parse(requests.selection.to) - 6 * 3600_000);
  expect(body.mode).toBe('indexed_observations');expect(body.analytics.missingTimestampCount).toBe(0);
  expect(body.coverage.completeForRegisteredContracts).toBe(true);
  expect(Date.parse(body.coverage.fromTime)).toBeLessThanOrEqual(Date.parse(data.previous.from));
  expect(data.status).toBe('available');expect(data.current.complete).toBe(true);expect(data.previous.complete).toBe(true);
  expect(data.metrics).toHaveLength(10);
  for(const metric of data.metrics){
    for(const period of ['current','previous']){const n=(key:string)=>Number(data.metrics.find((m:{key:string})=>m.key===key)[period]);const empty=metric.key.startsWith('firstReport')?n('reportedRequests')===0:['reportCoverage','reportsPerRequest'].includes(metric.key)?n('reportedRequests')+n('unreportedRequests')===0:false;
      if(empty){expect(metric[period]).toBeNull();expect(metric.emptyValueLabel).toBeTruthy();}else expect(metric[period],metric.key+' '+period).not.toBeNull();}
    if(metric.current!==null&&metric.previous!==null){expect(metric.delta).not.toBeNull();expect(Number(metric.delta)).toBeCloseTo(Number(metric.current)-Number(metric.previous),5);}else expect(metric.delta).toBeNull();
  }
  const byKey=Object.fromEntries(data.metrics.map((m:{key:string})=>[m.key,m]))as Record<string,{current:string;previous:string;deltaUnit?:string;percentChange:number|null}>;
  expect(Number(byKey.reportedRequests!.current)+Number(byKey.unreportedRequests!.current)).toBe(body.analytics.requestCohort.requestCount);
  expect(Number(byKey.reportedRequests!.current)).toBe(body.analytics.firstReportLatency.count);
  if(body.analytics.requestCohort.reportObservedRate!==null)expect(Number(byKey.reportCoverage!.current)).toBeCloseTo(body.analytics.requestCohort.reportObservedRate*100,5);
  expect(byKey.reportCoverage!.deltaUnit).toBe('pp');expect(byKey.reportCoverage!.percentChange).toBeNull();
  if(body.analytics.firstReportLatency.count)expect(Number(byKey.firstReportP50!.current)).toBeLessThanOrEqual(Number(byKey.firstReportP90!.current));
  const historical=await request.get(`/api/v1/network/tasks/${canary.chainId}/${canary.contractAddress}/${canary.taskId}`);
  expect(historical.status()).toBe(200);const task=await historical.json();expect(task.requestObserved).toBe(true);
  expect(task.events).toContainEqual(expect.objectContaining({kind:'SubmitTask',blockNumber:canary.blockNumber,blockHash:canary.blockHash,transactionHash:canary.transactionHash,logIndex:canary.logIndex,timestamp:canary.timestamp}));
  const historicalEvent=task.events.find((e:{transactionHash:string;logIndex:string})=>e.transactionHash===canary.transactionHash&&e.logIndex===canary.logIndex);
  const registry=await(await request.get('/api/v1/sources')).json(),provider=registry.items.find((s:{id:string})=>s.id===historicalEvent.sourceId);
  expect(provider).toMatchObject({status:'indexed',coverageRole:'supplemental'});expect(provider.contributesTo.some((scope:{chainId:number})=>scope.chainId===8453)).toBe(true);expect(provider.observations).toEqual([]);
  const raw=await request.get('/api/v1/exports/metrics.csv',{params:{domain:'network',fromBlock:canary.blockNumber,toBlock:canary.blockNumber,taskId:canary.taskId}});expect(raw.status()).toBe(200);
  const [rawHeader,...rawRows]=parseCsv(await raw.text());const archivedRow=rawRows.find(row=>row[rawHeader.indexOf('transaction_hash')]===canary.transactionHash&&row[rawHeader.indexOf('log_index')]===canary.logIndex)!;
  expect(archivedRow).toBeTruthy();expect(archivedRow[rawHeader.indexOf('source_id')]).toBe(provider.id);expect(archivedRow[rawHeader.indexOf('source_url')]).toBe(provider.url);expect(canary.verifiedSources).toContain(provider.url);
  await page.goto(`/network?range=${range}&interval=day`);
  const panel=page.getByRole('region',{name:'Network activity · period comparison',exact:true});
  await expect(panel).toHaveAttribute('data-comparison-status','available');
  await expect(panel.locator('.strategy-comparison-row')).toHaveCount(10);
  const paired = await assertProductionComparisonCsv(page,panel,'Network activity · period comparison',body.snapshotId,[data],testInfo);
  await expect(panel.locator('.comparison-bars rect')).toHaveCount(paired*2);
  await expect(panel).not.toContainText('Needs both periods');if(paired===10)await expect(panel).not.toContainText('Unavailable');
  const size=await page.evaluate(()=>({width:document.documentElement.clientWidth,content:document.documentElement.scrollWidth}));expect(size.content).toBeLessThanOrEqual(size.width+1);
  const chains = page.getByRole('region', {name:'zkTLS requests by chain'});
  await expect(chains.getByText('BNB Smart Chain', {exact:false})).toBeVisible();
  await expect(chains.getByText('Total indexed requests', {exact:true})).toBeVisible();
  await expect(chains.locator('.request-coverage-total dd')).toHaveText(/^[0-9,]+$/);
  const scan=await new AxeBuilder({page}).include('.network-comparison').withTags(['wcag2a','wcag2aa','wcag21aa','wcag22aa']).analyze();expect(scan.violations.map(v=>({id:v.id,targets:v.nodes.map(n=>n.target)}))).toEqual([]);
  await page.evaluate(()=>{if(document.activeElement instanceof HTMLElement)document.activeElement.blur();});
  await testInfo.attach('network-'+range+'-'+testInfo.project.name,{body:await panel.screenshot(),contentType:'image/png'});
});
