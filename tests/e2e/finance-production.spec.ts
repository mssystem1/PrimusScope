import{readFile}from'node:fs/promises';
import AxeBuilder from'@axe-core/playwright';
import{expect,test}from'@playwright/test';
import{parseCsv}from'./csv';

function rawDecimal(value:string){const negative=value.startsWith('-'),[whole,fraction='']=value.replace(/^-/,'').split('.');return(negative?-1n:1n)*(BigInt(whole!)*10n**18n+BigInt(fraction.padEnd(18,'0')));}
for(const range of ['7d','30d'])test(`production Finance ${range} retains full flows, stock/APY history and exact comparisons`,async({page,request},testInfo)=>{
  test.setTimeout(150000);
  const health=await request.get('/api/v1/status/indexer');expect(health.status()).toBe(200);const status=await health.json();expect(status.publication).toBe('available');expect(status.collectorFailure).toBeNull();expect(status.domains.every((d:{stale:boolean;quarantined:boolean})=>!d.stale&&!d.quarantined)).toBe(true);
  const response=await request.get(`/api/v1/finance/analytics?range=${range}&interval=day`);expect(response.status()).toBe(200);const body=await response.json();expect(body.mode).toBe('indexed_observations');
  expect(body.operations.historyComplete).toBe(true);expect(body.strategy.sampleHistoryComplete).toBe(true);expect(body.strategy.flowHistoryComplete).toBe(true);expect(body.strategy.sampleGaps).toEqual([]);
  expect(body.strategy.points.length).toBeGreaterThan(0);
  for(const point of body.strategy.points){expect(point.apy7d,point.label+' 7D lookback').not.toBeNull();expect(point.apy30d,point.label+' 30D lookback').not.toBeNull();}
  for(const group of Object.values(body.comparison)as {status:string;current:{complete:boolean};previous:{complete:boolean};metrics:{key:string;current:string|null;previous:string|null;delta:string|null;deltaUnit?:string;percentChange:number|null}[]}[]){
    expect(group.status).toBe('available');expect(group.current.complete).toBe(true);expect(group.previous.complete).toBe(true);
    for(const m of group.metrics){expect(m.current,m.key+' current').not.toBeNull();expect(m.previous,m.key+' previous').not.toBeNull();expect(m.delta,m.key+' change').not.toBeNull();expect(rawDecimal(m.current!)-rawDecimal(m.previous!)).toBe(rawDecimal(m.delta!));if(m.key.startsWith('apy')){expect(m.deltaUnit).toBe('pp');expect(m.percentChange).toBeNull();}}
  }
  await page.goto(`/finance?range=${range}&interval=day`);for(const name of ['U / eU','USDT / eUSDT'])await expect(page.getByRole('heading',{name,exact:true})).toBeVisible();
  const panel=page.getByRole('region',{name:'Shared strategy comparison',exact:true});await expect(panel).toHaveAttribute('data-comparison-status','available');await expect(panel.locator('.strategy-comparison-row')).toHaveCount(8);await expect(panel.locator('.comparison-bars rect')).toHaveCount(16);await expect(panel).not.toContainText('Unavailable');
  const apy=page.getByRole('region',{name:'APY · 7D and 30D',exact:true});await expect(apy.getByLabel('APY measurement coverage',{exact:true})).not.toContainText('Gaps need');
  const[download]=await Promise.all([page.waitForEvent('download'),panel.getByRole('button',{name:'Export comparison CSV for Shared strategy comparison',exact:true}).click()]);
  const[header,...rows]=parseCsv(await readFile((await download.path())!,'utf8'));expect(rows).toHaveLength(8);
  const metrics=[...body.comparison.strategyFlows.metrics,...body.comparison.strategyValue.metrics];
  for(const row of rows){const m=metrics.find((m:{label:string})=>m.label===row[header.indexOf('metric')]);expect(m).toBeTruthy();for(const[column,key]of[['current','current'],['previous','previous'],['absolute_change','delta']])expect(row[header.indexOf(column!)]).toBe(m[key!]);}
  const size=await page.evaluate(()=>({width:document.documentElement.clientWidth,content:document.documentElement.scrollWidth}));expect(size.content).toBeLessThanOrEqual(size.width+1);
  const scan=await new AxeBuilder({page}).include('.analytics-dashboard').withTags(['wcag2a','wcag2aa','wcag21aa','wcag22aa']).analyze();expect(scan.violations.map(v=>({id:v.id,targets:v.nodes.map(n=>n.target)}))).toEqual([]);
  await page.evaluate(()=>{if(document.activeElement instanceof HTMLElement)document.activeElement.blur();});
  await testInfo.attach('finance-'+range+'-'+testInfo.project.name,{body:await panel.screenshot(),contentType:'image/png'});
});
