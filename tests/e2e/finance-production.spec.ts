import AxeBuilder from'@axe-core/playwright';
import{expect,test}from'@playwright/test';
import{assertProductionComparisonCsv,rawDecimal}from'./production-comparison';

for(const range of ['7d','30d'])test(`production Finance ${range} retains full flows, stock/APY history and exact comparisons`,async({page,request},testInfo)=>{
  test.setTimeout(150000);
  const response=await request.get(`/api/v1/finance/analytics?range=${range}&interval=day`);expect(response.status()).toBe(200);const body=await response.json();expect(body.mode).toBe('indexed_observations');
  expect(body.operations.historyComplete, 'Finance route event coverage').toBe(true);
  expect(body.strategy.sampleHistoryComplete, 'Shared strategy stock sample coverage').toBe(true);
  const flowThrough = body.strategy.flowCoverage?.toTime ?? 'none';
  expect(body.strategy.flowHistoryComplete,
    `Shared strategy flows covered through ${flowThrough}, selection ends ${body.strategy.requestedTo}`,
  ).toBe(true);
  expect(body.strategy.sampleGaps).toEqual([]);
  expect(body.strategy.points.length).toBeGreaterThan(0);
  for(const point of body.strategy.points){expect(point.apy7d,point.label+' 7D lookback').not.toBeNull();expect(point.apy30d,point.label+' 30D lookback').not.toBeNull();}
  for(const group of Object.values(body.comparison)as {status:string;current:{complete:boolean};previous:{complete:boolean};metrics:{key:string;current:string|null;previous:string|null;delta:string|null;deltaUnit?:string;percentChange:number|null}[]}[]){
    expect(group.status).toBe('available');expect(group.current.complete).toBe(true);expect(group.previous.complete).toBe(true);
    for(const m of group.metrics){expect(m.current,m.key+' current').not.toBeNull();expect(m.previous,m.key+' previous').not.toBeNull();expect(m.delta,m.key+' change').not.toBeNull();expect(rawDecimal(m.current!)-rawDecimal(m.previous!)).toBe(rawDecimal(m.delta!));if(m.key.startsWith('apy')){expect(m.deltaUnit).toBe('pp');expect(m.percentChange).toBeNull();}}
  }
  const query = `?range=${range}&interval=day`;
  if (range === '7d') {
    await page.goto('/finance' + query);
    for (const name of ['U / eU', 'USDT / eUSDT']) {
      await expect(page.getByRole('link', { name: `View ${name} analytics`, exact: true })).toBeVisible();
    }
    await page.getByRole('link', { name: 'View Unitas analytics', exact: true }).click();
  } else {
    await page.goto('/finance/unitas' + query);
  }
  await expect(page.getByRole('heading', { name: 'Shared Unitas strategy', exact: true })).toBeVisible();
  const panel=page.getByRole('region',{name:'Shared strategy comparison',exact:true});await expect(panel).toHaveAttribute('data-comparison-status','available');await expect(panel.locator('.strategy-comparison-row')).toHaveCount(8);await expect(panel.locator('.comparison-bars rect')).toHaveCount(16);await expect(panel).not.toContainText('Unavailable');
  const apy=page.getByRole('region',{name:'APY · 7D and 30D',exact:true});await expect(apy.getByLabel('APY measurement coverage',{exact:true})).not.toContainText('Gaps need');
  await assertProductionComparisonCsv(page,panel,'Shared strategy comparison',body.snapshotId,
    [body.comparison.strategyFlows,body.comparison.strategyValue],testInfo);
  const size=await page.evaluate(()=>({width:document.documentElement.clientWidth,content:document.documentElement.scrollWidth}));expect(size.content).toBeLessThanOrEqual(size.width+1);
  const scan=await new AxeBuilder({page}).include('.analytics-dashboard').withTags(['wcag2a','wcag2aa','wcag21aa','wcag22aa']).analyze();expect(scan.violations.map(v=>({id:v.id,targets:v.nodes.map(n=>n.target)}))).toEqual([]);
  await page.evaluate(()=>{if(document.activeElement instanceof HTMLElement)document.activeElement.blur();});
  await testInfo.attach('finance-'+range+'-'+testInfo.project.name,{body:await panel.screenshot(),contentType:'image/png'});
});
