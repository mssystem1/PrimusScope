import type { NetworkEvent, ObservationSet } from '@primusscope/api-schema';
import { BscRequestIndexSchema, BSC_TASK_CONTRACT, type BscRequestIndex } from '@primusscope/storage/bsc-requests';
import { readBscRequestBlob } from '@primusscope/storage/blob';
import bundled from '../../../data/observations/bsc-task-requests.json';

const seed = BscRequestIndexSchema.safeParse(bundled).data ?? null;
let cached: BscRequestIndex | null = seed;
let checkedAt = 0;
let inFlight: Promise<BscRequestIndex | null> | undefined;

/** Independent request history stays readable from the last validated index on a Blob failure. */
export async function getBscRequestIndex() {
  const hosted = ['hosted', 'blob'].includes(process.env.PRIMUSSCOPE_DATA_MODE ?? '');
  if (!hosted) return null;
  if (!process.env.BLOB_READ_WRITE_TOKEN) return seed;
  if (Date.now() - checkedAt < 60_000) return cached;
  if (!inFlight) {
    inFlight = readBscRequestBlob(true).then(blob => {
      if (blob && (!cached || (blob.index.from.hash === cached.from.hash &&
          BigInt(blob.index.to.block) >= BigInt(cached.to.block)))) cached = blob.index;
      return cached;
    }).catch(() => cached).finally(() => {
      checkedAt = Date.now();
      inFlight = undefined;
    });
  }
  return inFlight;
}

type Window = { from: string; to: string };

const within = (value: string | null, from: number, to: number) => {
  const ms = value ? Date.parse(value) : NaN;
  return ms >= from && ms <= to;
};

export function countTaskRequests(events: readonly NetworkEvent[], window?: Window) {
  const tasks = new Set<string>();
  const from = window ? Date.parse(window.from) : 0, to = window ? Date.parse(window.to) : 0;
  for (const event of events) {
    if (event.kind === 'SubmitTask' && event.taskId &&
        (!window || within(event.timestamp, from, to))) tasks.add(event.taskId.toLowerCase());
  }
  return tasks.size;
}

export function buildRequestCoverage(
  network: ObservationSet['network'], bsc: BscRequestIndex | null, selection?: Window,
) {
  const baseBounds = network.coverage.fromTime && network.coverage.toTime
    ? { from: network.coverage.fromTime, to: network.coverage.toTime } : null;
  const bscBounds = bsc ? { from: bsc.from.time, to: bsc.to.time } : null;
  const intersect = (first: Window | null, second: Window | null): Window | null => {
    if (!first || !second) return null;
    const from = Math.max(Date.parse(first.from), Date.parse(second.from));
    const to = Math.min(Date.parse(first.to), Date.parse(second.to));
    return from <= to ? { from: new Date(from).toISOString(), to: new Date(to).toISOString() } : null;
  };
  const baseWindow = selection ? intersect(baseBounds, selection) : baseBounds;
  const bscWindow = selection ? intersect(bscBounds, selection) : bscBounds;
  const sharedWindow = intersect(baseWindow, bscWindow);
  const baseCount = (window: Window | null) => window ? countTaskRequests(network.events, window) : null;
  const bscCount = (window: Window | null) => {
    if (!window || !bsc) return null;
    const from = Date.parse(window.from), to = Date.parse(window.to);
    return new Set(bsc.requests.filter(item => within(item.time, from, to)).map(item => item.taskId)).size;
  };

  const base = { chainId: 8453, contract: network.taskContract, window: baseWindow, count: baseCount(baseWindow) };
  const bnb = { chainId: 56, contract: BSC_TASK_CONTRACT, window: bscWindow, count: bscCount(bscWindow),
    blocks: bsc ? { from: bsc.from.block, to: bsc.to.block } : null };
  const sharedBase = sharedWindow ? baseCount(sharedWindow)! : 0;
  const sharedBsc = sharedWindow ? bscCount(sharedWindow)! : 0;
  return {
    selection: selection ?? null,
    base,
    bsc: bnb,
    indexedTotal: base.count === null && bnb.count === null ? null : (base.count ?? 0) + (bnb.count ?? 0),
    combined: sharedWindow ? {
      window: sharedWindow,
      baseCount: sharedBase,
      bscCount: sharedBsc,
      count: sharedBase + sharedBsc,
      completeForSelection: !!selection && Date.parse(sharedWindow.from) === Date.parse(selection.from) &&
        Date.parse(sharedWindow.to) === Date.parse(selection.to),
    } : null,
  };
}

export type RequestCoverageData = ReturnType<typeof buildRequestCoverage>;
