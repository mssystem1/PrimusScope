import { setTimeout as pause } from 'node:timers/promises';
import { getEventSelector } from 'viem';
import { BSC_TASK_CONTRACT, type BscRequestIndex, type RequestAnchor } from '@primusscope/storage/bsc-requests';
import { FetchRpc } from './fetch-rpc';
import { reconcileReceipt, verifyPins } from './indexer';
import { header, hexQuantity, NETWORK_ABI, projectLog, UPGRADED_TOPIC, WorkerError, type Source } from './registry';
import type { Rpc } from './rpc';

const submit = NETWORK_ABI[0];
export const bscRequestSource: Source = {
  domain: 'network', chainId: 56, sourceId: 'bsc-task-publicnode',
  endpoint: 'https://bsc-rpc.publicnode.com',
  seedBlock: '133300000', seedHash: '0x0b3cc39ac565a23743bf8964b38dffd95f9d26fb9c9ae11aae58fb9df902cef5',
  contracts: [{
    address: BSC_TASK_CONTRACT,
    implementation: '0x1fc2c826df5a877dca96e7acaf5c0cef4dfdda3b',
    proxyCodeSha256: 'f804923a0fa43e5637bff942f1170cb69d9ac35960b400a19a9f9b790706d540',
    implementationCodeSha256: 'd2c9ce364448adc65c7b7c0064dc97c9f19b75d496d674f9ae6a1cc1515f5bc6',
  }],
  abi: [submit],
  topics: [getEventSelector(submit), UPGRADED_TOPIC],
  compatibility: 'Pinned Primus Network Core SDK SubmitTask ABI and BSC proxy implementation',
};

const quantity = (n: bigint) => '0x' + n.toString(16);
const chunkSize = 10_000n;
const liveMaxBlocks = 80_000n;
export async function bscRequestAnchor(rpc: Rpc, block: bigint | 'finalized'): Promise<RequestAnchor> {
  const blockHeader = header(await rpc.call('eth_getBlockByNumber', [
    block === 'finalized' ? block : quantity(block), false,
  ]), block === 'finalized' ? undefined : block);
  return { block: String(blockHeader.number), hash: blockHeader.hash, time: blockHeader.time };
}

const transient = new Set(['RPC_ARCHIVE_UNAVAILABLE', 'REQUEST_TIMEOUT', 'HTTP_SERVER_ERROR', 'RPC_TRANSPORT_ERROR']);

async function requestLogs(rpc: Rpc, from: bigint, to: bigint) {
  const params = [{
    address: BSC_TASK_CONTRACT, fromBlock: quantity(from), toBlock: quantity(to),
    topics: [bscRequestSource.topics],
  }];
  try {
    return await rpc.call('eth_getLogs', params);
  } catch (error) {
    if (!(error instanceof WorkerError) || !transient.has(error.code)) throw error;
    await pause(250);
    return await rpc.call('eth_getLogs', params);
  }
}

async function scanChunk(rpc: Rpc, from: bigint, to: bigint): Promise<BscRequestIndex['requests']> {
  try {
    const logs = await requestLogs(rpc, from, to);
    if (!Array.isArray(logs)) throw new WorkerError('INVALID_LOG');
    if (logs.length >= 250) throw new WorkerError('EVENT_LIMIT', true);
    const requests: BscRequestIndex['requests'] = [];
    const blocks = new Map<string, RequestAnchor>();
    for (const raw of logs) {
      const parsed = projectLog(raw, bscRequestSource, from, to);
      const event = parsed.event;
      if (event.kind !== 'SubmitTask' || !event.taskId) throw new WorkerError('UNKNOWN_EVENT');
      let anchor = blocks.get(event.blockNumber);
      if (!anchor) {
        anchor = await bscRequestAnchor(rpc, BigInt(event.blockNumber));
        blocks.set(event.blockNumber, anchor);
      }
      if (anchor.hash !== event.blockHash) throw new WorkerError('BLOCK_HASH_MISMATCH');
      reconcileReceipt(await rpc.call('eth_getTransactionReceipt', [event.transactionHash]), [parsed]);
      requests.push({ taskId: event.taskId, time: anchor.time, id: event.id });
    }
    return requests;
  } catch (error) {
    if (!(error instanceof WorkerError) || !error.splitRange || from === to) throw error;
    const middle = (from + to) / 2n;
    return [...await scanChunk(rpc, from, middle), ...await scanChunk(rpc, middle + 1n, to)];
  }
}

export async function scanBscRequestRange(
  rpc: Rpc, from: bigint, to: bigint, progress?: (through: bigint) => void,
): Promise<BscRequestIndex['requests']> {
  const requests = new Map<string, BscRequestIndex['requests'][number]>();
  for (let cursor = from; cursor <= to; cursor += chunkSize) {
    const end = cursor + chunkSize - 1n < to ? cursor + chunkSize - 1n : to;
    for (const request of await scanChunk(rpc, cursor, end)) {
      const previous = requests.get(request.id);
      if (previous && (previous.taskId !== request.taskId || previous.time !== request.time)) {
        throw new WorkerError('DUPLICATE_LOG_CONFLICT');
      }
      requests.set(request.id, request);
    }
    progress?.(end);
  }
  return [...requests.values()];
}

export async function advanceBscRequests(previous: BscRequestIndex, deadlineAt: number,
  rpc: Rpc = new FetchRpc(bscRequestSource.endpoint, {
    maxRequests: 180, maxSeconds: 30, deadlineAt, timeoutSeconds: 5,
    maxResponseBytes: 2_000_000, minIntervalMs: 125,
  }),
): Promise<BscRequestIndex> {
  if (hexQuantity(await rpc.call('eth_chainId', [])) !== 56n) throw new WorkerError('CHAIN_MISMATCH');
  const finalized = await bscRequestAnchor(rpc, 'finalized');
  const last = BigInt(previous.to.block);
  if (BigInt(finalized.block) <= last) return previous;
  const anchor = await bscRequestAnchor(rpc, last);
  if (anchor.hash !== previous.to.hash) throw new WorkerError('COVERAGE_ANCHOR_CHANGED');
  const target = BigInt(finalized.block) > last + liveMaxBlocks ? last + liveMaxBlocks : BigInt(finalized.block);
  const to = target === BigInt(finalized.block) ? finalized : await bscRequestAnchor(rpc, target);
  await verifyPins(rpc, bscRequestSource, BigInt(finalized.block));
  const requests = await scanBscRequestRange(rpc, last + 1n, target);
  if ((await bscRequestAnchor(rpc, target)).hash !== to.hash) throw new WorkerError('TARGET_HASH_CHANGED');
  return { ...previous, to, requests: [...previous.requests, ...requests] };
}
