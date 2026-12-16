import { describe, expect, it } from 'vitest';
import { BSC_TASK_CONTRACT, type BscRequestIndex } from '@primusscope/storage/bsc-requests';
import type { ObservationSet } from '@primusscope/api-schema';
import { buildRequestCoverage } from './request-coverage';

const time = (day: number) => new Date(Date.UTC(2026, 11, day)).toISOString();
const hash = (n: number) => '0x' + n.toString(16).padStart(64, '0');
const network = {
  taskContract: '0x' + '1'.repeat(40),
  coverage: { fromTime: time(1), toTime: time(15) },
  events: [
    { kind: 'SubmitTask', taskId: hash(1), timestamp: time(2) },
    { kind: 'SubmitTask', taskId: hash(2), timestamp: time(7) },
    { kind: 'SubmitTask', taskId: hash(2), timestamp: time(9) },
    { kind: 'SubmitTask', taskId: hash(3), timestamp: time(14) },
    { kind: 'ReportResult', taskId: hash(4), timestamp: time(8) },
  ],
} as ObservationSet['network'];
const bsc: BscRequestIndex = {
  version: 1, contract: BSC_TASK_CONTRACT,
  from: { block: '51', hash: hash(51), time: time(5) },
  to: { block: '91', hash: hash(91), time: time(11) },
  requests: [7, 9].map(n => ({
    taskId: hash(2), time: time(n), id: `56:${BSC_TASK_CONTRACT}:${hash(n)}:0`,
  })),
};

describe('zkTLS request coverage by chain', () => {
  it('sums distinct chain-scoped tasks over shared coverage', () => {
    const coverage = buildRequestCoverage(network, bsc);
    expect(coverage.base.count).toBe(3);
    expect(coverage.bsc.count).toBe(1);
    expect(coverage.indexedTotal).toBe(4);
    expect(coverage.combined).toMatchObject({
      window: { from: time(5), to: time(11) }, baseCount: 1, bscCount: 1, count: 2,
    });
  });
  it('distinguishes a measured zero from a gap and a partially covered period', () => {
    const empty = buildRequestCoverage(network, bsc, { from: time(10), to: time(11) });
    expect(empty.combined).toMatchObject({ count: 0, completeForSelection: true });
    const partial = buildRequestCoverage(network, bsc, { from: time(2), to: time(6) });
    expect(partial.combined).toMatchObject({ count: 0, completeForSelection: false });
    expect(partial.base.count).toBe(1);
    const missing = buildRequestCoverage(network, bsc, { from: time(13), to: time(15) });
    expect(missing.bsc.count).toBeNull();
    expect(missing.combined).toBeNull();
    expect(missing.indexedTotal).toBe(1);
  });
});
