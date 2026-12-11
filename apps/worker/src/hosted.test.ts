import { PGlite } from '@electric-sql/pglite';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, expect, it, vi } from 'vitest';
import { ObservationSetSchema } from '@primusscope/api-schema';
import { SQLiteStore, StorageError } from '@primusscope/storage';
import { PostgresPublicationStore } from '@primusscope/storage/postgres';
import recorded from '../../../data/observations/current.json';
import strategyJson from '../../../data/strategy/unitas-history.json';
import { FinanceStrategySchema } from '@primusscope/api-schema';
import { collectHosted } from './hosted';
import type { runOnce, RunReport } from './indexer';

let database: PGlite;
// PostgreSQL/WASM cold start and durable restart exercise real I/O.
vi.setConfig({testTimeout:15000});
afterEach(async () => { await database?.close(); });
async function fixture() {
  database = new PGlite();
  const store = new PostgresPublicationStore({ async query(sql, values = []) {
    return { rows: (await database.query<Record<string, unknown>>(sql, values)).rows };
  } });
  await store.migrate();
  const directory = mkdtempSync(join(tmpdir(), 'primusscope-hosted-seed-'));
  const local = new SQLiteStore(join(directory, 'seed.sqlite'));
  try {
    local.initialize(ObservationSetSchema.parse(recorded), { finance: '0x' + '11'.repeat(32), network: '0x' + '22'.repeat(32) });
    await store.initialize(local.exportPublication());
  } finally { local.close(); rmSync(directory, { recursive: true, force: true }); }
  return store;
}
const collector = { mode: 'scheduled', provider: 'vercel_cron', intervalMinutes: 15, runUrl: null } as const;
const rpcFor = () => ({ requestsMade: 0, async call() { throw new Error('Unexpected RPC'); } });
const advance: typeof runOnce = async (store, _rpc, domain) => {
  const current = store.getCheckpoint(domain), token = store.acquireLease(domain, 'test')!.token;
  const toBlock = String(BigInt(current.toBlock) + 1n), at = new Date().toISOString();
  store.commitRange(domain, token, { fromBlock: toBlock, toBlock, previousBlockHash: current.blockHash,
    toBlockHash: '0x' + '33'.repeat(32), toTime: new Date(Date.parse(current.toTime) + 1000).toISOString(), observedAt: at, events: [] });
  store.recordRun(domain, token, { outcome: 'advanced', at, targetFinalizedBlock: toBlock,
    sourceAsOf: new Date(Date.parse(current.toTime) + 1000).toISOString() });
  store.releaseLease(token);
  return { domain, outcome: 'advanced', toBlock } as RunReport;
};
it('stages new ranges without loading existing events into the reducer and publishes the full history once', async () => {
  const store = await fixture(), publish = vi.spyOn(store, 'publish'), before = (await store.read())!;
  const original = before.publication.snapshot;
  const newTime = new Date(Date.parse(original.network.coverage.toTime) + 1_000).toISOString();
  const incoming = {
    ...original.network.events[0]!, id: 'new-network-event',
    blockNumber: String(BigInt(original.network.coverage.toBlock) + 1n),
    blockHash: '0x' + '33'.repeat(32), transactionHash: '0x' + 'aa'.repeat(32),
    timestamp: newTime,
  };
  const result = await collectHosted({
    store, collector: { ...collector, intervalMinutes: 60 }, commitOnce: true, rpcFor,
    async runDomain(local, rpc, domain, limits, sourceFactory) {
      expect(local.readSnapshot()[domain].events).toEqual([]);
      if (domain === 'finance') return advance(local, rpc, domain, limits, sourceFactory);
      const current = local.getCheckpoint(domain);
      const lease = local.acquireLease(domain, 'test')!;
      local.commitRange(domain, lease.token, {
        fromBlock: current.nextBlock, toBlock: current.nextBlock, previousBlockHash: current.blockHash,
        toBlockHash: incoming.blockHash, toTime: newTime, observedAt: new Date().toISOString(), events: [incoming],
      });
      local.releaseLease(lease.token);
      return { domain, outcome: 'advanced', toBlock: current.nextBlock } as RunReport;
    },
  });
  expect(result.outcome).toBe('completed');
  expect(publish).toHaveBeenCalledTimes(1);
  const after = (await store.read())!.publication.snapshot;
  expect(after.finance.events).toEqual(original.finance.events);
  expect(after.network.events).toEqual([...original.network.events, incoming]);
  expect(after.snapshotId).not.toBe(original.snapshotId);
  for (const domain of ['finance', 'network'] as const) {
    expect(BigInt(after[domain].coverage.toBlock)).toBe(BigInt(original[domain].coverage.toBlock) + 1n);
  }
});
it('retries a failed cold archive read before lease admission without duplicate domain work',async()=>{
 const store=await fixture(),acquire=vi.spyOn(store,'acquireLease').mockRejectedValueOnce(new StorageError('SOURCE_UNAVAILABLE')),publish=vi.spyOn(store,'publish'),run=vi.fn(advance);
 const result=await collectHosted({store,collector,commitOnce:true,rpcFor,runDomain:run});
 expect(result.outcome).toBe('completed');expect(acquire).toHaveBeenCalledTimes(2);expect(run).toHaveBeenCalledTimes(2);expect(publish).toHaveBeenCalledTimes(1);
});

it('retains strategy observations through the next domain commit and a fresh collector job',async()=>{
  const store=await fixture(),strategy=FinanceStrategySchema.parse(strategyJson);
  const result = await collectHosted({store,collector,rpcFor,runDomain:advance,
    collectStrategy:async()=>({strategy,anchorIssueCode:'APY_ANCHORS_PENDING'})});
  expect(result.outcome).toBe('completed');
  expect(result.reports).toContainEqual({domain:'strategy',outcome:'idle',code:'APY_ANCHORS_PENDING'});
  expect((await store.read())?.publication.snapshot.finance.strategy).toEqual(strategy);
  await collectHosted({store,collector,rpcFor,runDomain:advance});
  expect((await store.read())?.publication.snapshot.finance.strategy).toEqual(strategy);
});

it('persists a completed domain before a later failure and resumes in a fresh job', async () => {
  const store = await fixture(), before = (await store.read())!;
  const first = await collectHosted({ store, collector, rpcFor, runDomain: async (...args) => {
    if (args[2] === 'network') throw new Error('provider response with private payload');
    return advance(...args);
  } });
  expect(first).toMatchObject({ outcome: 'partial', revision: '2' });
  expect(JSON.stringify(first)).not.toContain('private payload');
  const middle = (await store.read())!;
  expect(BigInt(middle.publication.snapshot.finance.coverage.toBlock)).toBe(BigInt(before.publication.snapshot.finance.coverage.toBlock) + 1n);
  expect(middle.publication.snapshot.network.coverage).toEqual(before.publication.snapshot.network.coverage);
  await collectHosted({ store, collector, rpcFor, runDomain: advance });
  const after = (await store.read())!;
  expect(BigInt(after.publication.snapshot.finance.coverage.toBlock)).toBe(BigInt(before.publication.snapshot.finance.coverage.toBlock) + 2n);
  expect(BigInt(after.publication.snapshot.network.coverage.toBlock)).toBe(BigInt(before.publication.snapshot.network.coverage.toBlock) + 1n);
  expect(after.publication.collector).toEqual(collector);
});
it('makes no reducer or provider calls while another collector owns the database lease', async () => {
  const store = await fixture(); await store.acquireLease('other-job');
  let calls = 0;
  expect(await collectHosted({ store, collector, rpcFor: () => { calls++; return rpcFor(); }, runDomain: advance }))
    .toMatchObject({ outcome: 'busy', code: 'LEASE_BUSY' });
  expect(calls).toBe(0); expect((await store.read())?.revision).toBe('0');
});
it('publishes quarantine and stops before the next domain', async () => {
  const store = await fixture(); let domains = 0;
  const result = await collectHosted({ store, collector, rpcFor, runDomain: async (local, _rpc, domain) => {
    domains++; const lease = local.acquireLease(domain, 'test')!;
    local.quarantine(domain, lease.token, 'CHECKPOINT_HASH_CHANGED'); local.releaseLease(lease.token);
    return { domain, outcome: 'failed', code: 'CHECKPOINT_HASH_CHANGED' } as RunReport;
  } });
  expect(result.outcome).toBe('partial'); expect(domains).toBe(1);
  expect((await store.read())?.publication.checkpoints[0]?.quarantined).toBe(true);
});
