import { createHash } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ObservationSetSchema } from '@primusscope/api-schema';
import { SQLiteStore } from '@primusscope/storage';
import { MAX_BLOB_PUBLICATION_BYTES, validatePublication } from '@primusscope/storage/publication';
import { expect, it } from 'vitest';
import recorded from '../../../data/observations/current.json';
import { compactPublication, expandPublication } from '../../../packages/storage/src/compact-publication';
import {
  decodePartition, PARTITION_ROWS, planPartitionedPublication, restorePartitionedPublication, type PartitionData, type PartitionKind,
} from '../../../packages/storage/src/partitioned-publication';
import { prependNetworkHistory, type NetworkHistory } from './network-history';

const now = '2026-11-28T12:00:00.000Z';
const source = { id: 'base-history-archive', label: 'Base archive', kind: 'rpc', chainId:8453, url: 'https://mainnet.base.org' } as const;

function fixture() {
  const input = ObservationSetSchema.parse(recorded);
  const boundary = input.network.events[0]!;
  input.network.coverage.fromBlock = boundary.blockNumber;
  input.network.coverage.fromTime = boundary.timestamp;

  const directory = mkdtempSync(join(tmpdir(), 'primusscope-network-history-'));
  const store = new SQLiteStore(join(directory, 'history.sqlite'), { clock: () => new Date(now) });
  try {
    store.initialize(input, { finance: '0x' + '11'.repeat(32), network: '0x' + '22'.repeat(32) });
    const lease = store.acquireLease('network', 'test')!;
    const checkpoint = store.getCheckpoint('network');
    store.recordRun('network', lease.token, {
      at: now, outcome: 'idle', targetFinalizedBlock: checkpoint.toBlock, sourceAsOf: checkpoint.toTime,
    });
    store.releaseLease(lease.token);

    const fromBlock = String(BigInt(boundary.blockNumber) - 1n);
    const fromTime = new Date(Date.parse(boundary.timestamp!) - 1000).toISOString();
    const overlap = { ...boundary, id: 'archive:duplicate-boundary', sourceId: source.id };
    const earlier = {
      ...input.network.events.find(event => event.kind === 'WithdrawBalance')!,
      id: 'archive:historical-withdrawal', sourceId: source.id, blockNumber: fromBlock, timestamp: fromTime,
      transactionHash: '0x' + '33'.repeat(32), blockHash: '0x' + '44'.repeat(32),
    };
    const history: NetworkHistory = {
      fromBlock, fromTime, toBlock: boundary.blockNumber, toTime: boundary.timestamp!, complete: true,
      source, events: [overlap, earlier],
    };
    return { current: store.exportPublication(), history, overlap, earlier };
  } finally {
    store.close();
    rmSync(directory, { recursive: true, force: true });
  }
}

it('prepends verified Network history and preserves published facts and head metadata', () => {
  const { current, history, earlier } = fixture();
  const publicationTime = '2026-11-28T12:00:01.000Z';
  const result = prependNetworkHistory(current, history, publicationTime);
  const { snapshotId, ...body } = result.snapshot;
  expect(snapshotId).toBe(createHash('sha256').update(JSON.stringify(body)).digest('hex'));
  expect(result.snapshot).toEqual({
    ...current.snapshot, snapshotId, generatedAt: publicationTime,
    network: {
      ...current.snapshot.network,
      coverage: {
        ...current.snapshot.network.coverage, fromBlock: history.fromBlock, fromTime: history.fromTime,
        additionalSourceIds: [source.id],
      },
      events: [earlier, ...current.snapshot.network.events],
    },
    sources: [...current.snapshot.sources, source],
  });
  expect(result.snapshot.network.events[0]).toMatchObject({ kind: 'WithdrawBalance', taskId: null });
  expect(result.checkpoints).toEqual(current.checkpoints.map(checkpoint => checkpoint.domain === 'network'
    ? { ...checkpoint, fromBlock: history.fromBlock } : checkpoint));
  expect(result.collector).toEqual(current.collector);
  expect(current.snapshot.network.coverage.fromBlock).toBe(history.toBlock);
  expect(current.snapshot.sources).not.toContainEqual(source);
});

it('requires contiguous bounds and exact identity across the inclusive overlap', () => {
  const { current, history, overlap, earlier } = fixture();
  const reject = (value: NetworkHistory, code: string) => expect(() => prependNetworkHistory(current, value, now))
    .toThrowError(expect.objectContaining({ code }));
  reject({ ...history, toBlock: history.fromBlock }, 'NETWORK_HISTORY_BOUNDARY_MISMATCH');
  reject({ ...history, toTime: history.fromTime }, 'NETWORK_HISTORY_BOUNDARY_MISMATCH');
  reject({ ...history, events: [{ ...overlap, taskId: '0x' + '55'.repeat(32) }, earlier] }, 'NETWORK_HISTORY_EVENT_CONFLICT');
  reject({ ...history, events: [earlier] }, 'NETWORK_HISTORY_OVERLAP_MISMATCH');
  const extra = { ...overlap, id: 'archive:unexpected-event', logIndex: String(BigInt(overlap.logIndex) + 1n) };
  reject({ ...history, events: [...history.events, extra] }, 'NETWORK_HISTORY_OVERLAP_MISMATCH');
});

it('rejects history events outside registered source or contract and validates task cardinality', () => {
  const { current, history, overlap, earlier } = fixture();
  const invalid = expect.objectContaining({ code: 'INVALID_NETWORK_HISTORY_EVENT' });
  for (const event of [
    { ...earlier, sourceId: current.snapshot.network.coverage.sourceId },
    { ...earlier, contractAddress: '0x' + 'ab'.repeat(20) },
    { ...earlier, taskId: overlap.taskId },
    { ...overlap, taskId: null },
  ]) {
    expect(() => prependNetworkHistory(current, { ...history, events: [overlap, event] }, now)).toThrowError(invalid);
  }
  const duplicate = { ...source, id: current.snapshot.network.coverage.sourceId };
  expect(() => prependNetworkHistory(current, { ...history, source: duplicate }, now))
    .toThrowError(expect.objectContaining({ code: 'NETWORK_HISTORY_SOURCE_COLLISION' }));
});

it('round-trips extra Network source IDs through compact rows, archived partitions and the tail', () => {
  const { current, history, overlap, earlier } = fixture();
  const archived = Array.from({ length: PARTITION_ROWS + 1 }, (_, index) => ({
    ...earlier, id: `archive:withdrawal:${index}`, logIndex: String(index),
  }));
  const publication = prependNetworkHistory(current, { ...history, events: [...archived, overlap] }, now);
  const compact = compactPublication(publication);
  expect(compact.snapshot.network.events[0]).toHaveLength(10);
  expect(compact.snapshot.network.events[archived.length]).toHaveLength(9);
  expect(validatePublication(expandPublication(compact), MAX_BLOB_PUBLICATION_BYTES)).toEqual(publication);

  const plan = planPartitionedPublication(publication);
  expect(plan.references.network).toHaveLength(1);
  expect(plan.tail).toMatchObject({ snapshot: { network: { events: compact.snapshot.network.events.slice(PARTITION_ROWS) } } });
  const parts: Record<PartitionKind, PartitionData[]> = { finance: [], network: [], strategyFlows: [] };
  for (const { kind, ref, body } of plan.uploads) parts[kind].push(decodePartition(kind, ref, body));
  expect(restorePartitionedPublication(plan.tail, plan.references, parts)).toEqual(publication);
});
