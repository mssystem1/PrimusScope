import { createHash } from 'node:crypto';
import { decodeEventLog, getEventSelector, toFunctionSelector, type Hex } from 'viem';
import { FinanceStrategySchema, type FinanceStrategy, type StrategySample } from '@primusscope/api-schema';
import baselineData from '../../../data/strategy/unitas-history.json';
import provenance from '../../../data/strategy/unitas-history-provenance.json';
import { FetchRpc } from './fetch-rpc';
import { POCKET_BSC_RPC, SENTIO_BSC_RPC, StrategyArchiveRpc } from './strategy-archive-rpc';
import { WorkerError, bytes, hash, header, hexQuantity, type Header } from './registry';
import type { Rpc } from './rpc';

const BLAST = 'https://bsc-mainnet.public.blastapi.io';
const PUBLICNODE = 'https://bsc-rpc.publicnode.com';
const PROVIDER_UNAVAILABLE = new Set([
  'RATE_LIMITED', 'RPC_ARCHIVE_UNAVAILABLE', 'REQUEST_TIMEOUT', 'HTTP_SERVER_ERROR', 'RPC_TRANSPORT_ERROR',
]);
const providerUnavailable = (error: unknown) => error instanceof WorkerError && PROVIDER_UNAVAILABLE.has(error.code);
const PROXY = '0xe9e8573bb351da16c6ee7ddac0cbc70b7f9784ae';
const IMPLEMENTATION = '0x8d5e94c1eaae7d71ed4fcba2402e6b03380354f8';
const VAULT = '0x385c279445581a186a4182a5503094ebb652ec71';
const ASSET = '0xea953ea6634d55dac6697c436b1e81a679db5882';
const SLOT = '0x360894a13ba1a3210667c828492db98dca3e2076cc3735a920a3ca505d382bbc';
const DEPOSIT_ABI = [{ type: 'event', name: 'Deposit', inputs: [
  { name: 'sender', type: 'address', indexed: true }, { name: 'owner', type: 'address', indexed: true },
  { name: 'assets', type: 'uint256', indexed: false }, { name: 'shares', type: 'uint256', indexed: false },
] }] as const;
const WITHDRAW_ABI = [{ type: 'event', name: 'Withdraw', inputs: [
  { name: 'sender', type: 'address', indexed: true }, { name: 'receiver', type: 'address', indexed: true },
  { name: 'owner', type: 'address', indexed: true }, { name: 'assets', type: 'uint256', indexed: false },
  { name: 'shares', type: 'uint256', indexed: false },
] }] as const;
const DEPOSIT = getEventSelector(DEPOSIT_ABI[0]);
const WITHDRAW = getEventSelector(WITHDRAW_ABI[0]);
const ERC4626_TOPICS = [DEPOSIT, WITHDRAW];
const sha256 = (hex: string) => createHash('sha256').update(Buffer.from(hex.slice(2), 'hex')).digest('hex');
const qty = (n: bigint) => `0x${n.toString(16)}`;
const word = (n: bigint) => n.toString(16).padStart(64, '0');
const abs = (n: bigint) => n < 0n ? -n : n;
type StrategyFlow = FinanceStrategy['flows'][number];
function addressWord(value: unknown): string {
  const raw = bytes(value, 32);
  if (raw.length !== 66 || !/^0x0{24}[0-9a-f]{40}$/.test(raw)) throw new WorkerError('STRATEGY_CALL_INVALID');
  return `0x${raw.slice(-40)}`;
}
function uintWord(value: unknown): bigint {
  const raw = bytes(value, 32);
  if (raw.length !== 66) throw new WorkerError('STRATEGY_CALL_INVALID');
  return BigInt(raw);
}
async function fixedCall(rpc: Rpc, to: string, signature: string, block: string, args = ''): Promise<unknown> {
  return bytes(await rpc.call('eth_call', [{ to, data: `${toFunctionSelector(signature)}${args}` }, block]), 32_000);
}
function runtimeHash(value: unknown) {
  const code = bytes(value);
  if (code === '0x') throw new WorkerError('STRATEGY_CODE_MISSING');
  return sha256(code);
}
function baseline(): FinanceStrategy { return FinanceStrategySchema.parse(baselineData); }
function asCode(error: unknown) {
  const code = error instanceof WorkerError ? error.code : 'FLOW_COLLECTION_FAILED';
  return code.startsWith('FLOW_') ? code : `FLOW_${code}`;
}

async function stockSample(rpc: Rpc, now: () => Date, requestedBlock?: bigint, sourceUrl: StrategySample['sourceUrl'] = BLAST): Promise<StrategySample> {
  if (hexQuantity(await rpc.call('eth_chainId', [])) !== 56n) throw new WorkerError('STRATEGY_WRONG_CHAIN');
  const tag = requestedBlock === undefined ? 'finalized' : qty(requestedBlock);
  const initial = header(await rpc.call('eth_getBlockByNumber', [tag, false]), requestedBlock);
  const block = qty(initial.number);
  const proxyCode = await rpc.call('eth_getCode', [PROXY, block]);
  const implementationCode = await rpc.call('eth_getCode', [IMPLEMENTATION, block]);
  const stakedCode = await rpc.call('eth_getCode', [VAULT, block]);
  const assetCode = await rpc.call('eth_getCode', [ASSET, block]);
  const slot = await rpc.call('eth_getStorageAt', [PROXY, SLOT, block]);
  const staked = await fixedCall(rpc, PROXY, 'staked()', block);
  const asset = await fixedCall(rpc, PROXY, 'usdu()', block);
  const assetDecimals = await fixedCall(rpc, ASSET, 'decimals()', block);
  const shareDecimals = await fixedCall(rpc, VAULT, 'decimals()', block);
  const totalAssets = await fixedCall(rpc, VAULT, 'totalAssets()', block);
  const totalSupply = await fixedCall(rpc, VAULT, 'totalSupply()', block);
  const unvested = await fixedCall(rpc, VAULT, 'getUnvestedAmount()', block);
  const convert = await fixedCall(rpc, VAULT, 'convertToAssets(uint256)', block, word(10n ** 18n));
  const exchange = await fixedCall(rpc, PROXY, 'calculateExchangeRate(uint256)', block, word(10n ** 18n));
  const balance = await fixedCall(rpc, ASSET, 'balanceOf(address)', block, word(BigInt(VAULT)));
  const pins = (provenance as typeof provenance & { validation: { bytecodeSha256: Record<string, string> } }).validation.bytecodeSha256;
  if (runtimeHash(proxyCode) !== pins.proxy || runtimeHash(implementationCode) !== pins.implementation
      || runtimeHash(stakedCode) !== pins.stakedVault || runtimeHash(assetCode) !== pins.asset) throw new WorkerError('STRATEGY_CODE_CHANGED');
  const slotValue = bytes(slot, 32);
  if (slotValue.length !== 66 || !/^0x0{24}/.test(slotValue) || `0x${slotValue.slice(-40)}` !== IMPLEMENTATION) throw new WorkerError('STRATEGY_IMPLEMENTATION_CHANGED');
  if (addressWord(staked) !== VAULT || addressWord(asset) !== ASSET || uintWord(assetDecimals) !== 18n || uintWord(shareDecimals) !== 18n) {
    throw new WorkerError('STRATEGY_METADATA_CHANGED');
  }
  const assets = uintWord(totalAssets), supply = uintWord(totalSupply), vested = uintWord(unvested), rate = uintWord(exchange);
  const conversion = uintWord(convert), held = uintWord(balance);
  if (held < vested || abs(held - vested - assets) > 2n || supply === 0n
      || abs((assets * 10n ** 18n / supply) - rate) > 2n
      || abs(conversion - rate) > 2n) throw new WorkerError('STRATEGY_ACCOUNTING_MISMATCH');
  const confirmed = header(await rpc.call('eth_getBlockByNumber', [block, false]), initial.number);
  if (confirmed.hash !== initial.hash) throw new WorkerError('STRATEGY_BLOCK_CHANGED');
  return { blockNumber: String(initial.number), blockHash: initial.hash, timestamp: initial.time,
    observedAt: now().toISOString(), sourceUrl, totalAssetsRaw: String(assets), totalSupplyRaw: String(supply),
    exchangeRateRaw: String(rate), unvestedRaw: String(vested) };
}

export async function collectStrategyStockSampleAt(rpc: Rpc, block: bigint, now: () => Date = () => new Date()): Promise<StrategySample> {
  if (block < 0n) throw new WorkerError('STRATEGY_INVALID_BLOCK');
  return stockSample(rpc, now, block);
}

const DAY_MS = 86400_000;
const STRATEGY_ANCHOR_TOLERANCE_MS = 2 * 3600_000;
const STRATEGY_ANCHOR_SEARCH_AIM_MS = 15 * 60_000;
async function findStrategyAnchor(previous: StrategySample[], latest: StrategySample, targetTime: number, flowRpc: Rpc, stockRpc: Rpc,
  now: () => Date): Promise<StrategySample | null> {
  const prior = previous.filter(item => Date.parse(item.timestamp) < Date.parse(latest.timestamp));
  const alreadyClose = prior.reduce<StrategySample | null>((best, item) => !best
    || Math.abs(Date.parse(item.timestamp) - targetTime) < Math.abs(Date.parse(best.timestamp) - targetTime) ? item : best, null);
  if (alreadyClose && BigInt(alreadyClose.exchangeRateRaw) > 0n && Math.abs(Date.parse(alreadyClose.timestamp) - targetTime) <= STRATEGY_ANCHOR_TOLERANCE_MS) return null;

  const ordered = [...prior, latest].sort((a, b) => Date.parse(a.timestamp) - Date.parse(b.timestamp));
  let lowSample: StrategySample | undefined, highSample: StrategySample | undefined;
  for (const item of ordered) {
    const time = Date.parse(item.timestamp);
    if (time <= targetTime) lowSample = item;
    if (time >= targetTime && !highSample) highSample = item;
  }
  if (!lowSample || !highSample || lowSample.blockNumber === highSample.blockNumber) return null;

  const verify = async (sample: StrategySample) => {
    const block = BigInt(sample.blockNumber);
    const found = header(await flowRpc.call('eth_getBlockByNumber', [qty(block), false]), block);
    if (found.hash !== sample.blockHash || found.time !== sample.timestamp) throw new WorkerError('STRATEGY_ANCHOR_BOUNDARY_CHANGED');
    return found;
  };
  let low = await verify(lowSample), high = await verify(highSample);
  if (low.number >= high.number || Date.parse(low.time) > targetTime || Date.parse(high.time) < targetTime) return null;
  let best = Math.abs(Date.parse(low.time) - targetTime) <= Math.abs(Date.parse(high.time) - targetTime) ? low : high;
  for (let i = 0; i < 25 && high.number - low.number > 1n; i++) {
    if (Math.abs(Date.parse(best.time) - targetTime) <= STRATEGY_ANCHOR_SEARCH_AIM_MS) break;
    const midNumber = (low.number + high.number) / 2n;
    const mid = header(await flowRpc.call('eth_getBlockByNumber', [qty(midNumber), false]), midNumber);
    if (Math.abs(Date.parse(mid.time) - targetTime) < Math.abs(Date.parse(best.time) - targetTime)) best = mid;
    if (Date.parse(mid.time) < targetTime) low = mid;
    else high = mid;
  }
  if (Math.abs(Date.parse(best.time) - targetTime) > STRATEGY_ANCHOR_TOLERANCE_MS) return null;
  const sample = await collectStrategyStockSampleAt(stockRpc, best.number, now);
  if (sample.blockHash !== best.hash || sample.timestamp !== best.time) throw new WorkerError('STRATEGY_ANCHOR_HEADER_MISMATCH');
  return sample;
}


/** Preset endpoints first, then chart observations; archive lookbacks never create new endpoints. */
export function strategyApyAnchorTargets(samples: StrategySample[], anchors: StrategySample[] = []) {
  const latest = samples.at(-1);
  if (!latest) return [];
  const endpoints = [latest];
  const latestTime = Date.parse(latest.timestamp);
  for (const days of [1, 7, 30]) {
    // Match the inclusive comparison windows; never select a future endpoint.
    const end = latestTime - days * DAY_MS - 1, from = end - days * DAY_MS;
    const endpoint = samples.findLast(sample => {
      const time = Date.parse(sample.timestamp);
      return time >= from && time <= end && end - time <= 36 * 3600_000;
    });
    if (endpoint) endpoints.push(endpoint);
  }
  endpoints.push(...samples.toReversed());
  const facts = [...samples, ...anchors], earliest = Math.min(...facts.map(s => Date.parse(s.timestamp)));
  const seen = new Set<string>();
  return endpoints.flatMap(endpoint => ([30, 7] as const).flatMap(days => {
    const endpointTime = Date.parse(endpoint.timestamp), targetTime = endpointTime - days * DAY_MS;
    const key = endpoint.blockNumber + ':' + days;
    if (seen.has(key) || targetTime < earliest - STRATEGY_ANCHOR_TOLERANCE_MS) return [];
    seen.add(key);
    const covered = facts.some(sample => BigInt(sample.exchangeRateRaw) > 0n && Date.parse(sample.timestamp) < endpointTime
      && Math.abs(Date.parse(sample.timestamp) - targetTime) <= STRATEGY_ANCHOR_TOLERANCE_MS);
    return covered ? [] : [{ key, endpoint, days, targetTime }];
  }));
}

export function mergeStrategyApyAnchors(strategy: FinanceStrategy, incoming: StrategySample[]): StrategySample[] {
  const latest = Date.parse(strategy.samples.at(-1)!.timestamp), earliest = Date.parse(strategy.samples[0]!.timestamp) - 30 * DAY_MS - STRATEGY_ANCHOR_TOLERANCE_MS;
  const plotted = new Set(strategy.samples.map(s => s.blockNumber));
  return [...new Map([...(strategy.apyAnchors ?? []), ...incoming].filter(s => !plotted.has(s.blockNumber)
    && Date.parse(s.timestamp) >= earliest && Date.parse(s.timestamp) < latest).map(s => [s.blockNumber, s])).values()]
    .sort((a, b) => Date.parse(a.timestamp) - Date.parse(b.timestamp)).slice(-5000);
}

/** Separate archive budgets keep missing APY lookbacks from starving live flows. */
export async function collectStrategyApyAnchors(previous: FinanceStrategy, options: {
  stockRpc?: Rpc; headerRpc?: Rpc; maxAnchors?: number; now?: () => Date; deadlineAt?: number;
} = {}): Promise<{ strategy: FinanceStrategy; anchorIssueCode?: string }> {
  const maxAnchors = options.maxAnchors ?? 4;
  if (!Number.isInteger(maxAnchors) || maxAnchors < 1 || maxAnchors > 8) throw new WorkerError('STRATEGY_INVALID_ANCHOR_LIMIT');
  let strategy = FinanceStrategySchema.parse(previous);
  if (!strategyApyAnchorTargets(strategy.samples, strategy.apyAnchors).length) return { strategy };
  const now = options.now ?? (() => new Date());
  const headerRpc = options.headerRpc ?? new FetchRpc(SENTIO_BSC_RPC,
    { maxRequests: 80, maxSeconds: 60, timeoutSeconds: 5, maxResponseBytes: 1_000_000, minIntervalMs: 125, deadlineAt: options.deadlineAt });
  const stockRpc = options.stockRpc ?? new FetchRpc(BLAST,
    { maxRequests: 72, maxSeconds: 60, timeoutSeconds: 5, maxResponseBytes: 1_000_000, minIntervalMs: 350, deadlineAt: options.deadlineAt });
  const skipped = new Set<string>();
  let added = 0;
  for (let attempt = 0; attempt < 16 && added < maxAnchors; attempt++) {
    const target = strategyApyAnchorTargets(strategy.samples, strategy.apyAnchors).find(item => !skipped.has(item.key));
    if (!target) break;
    try {
      const latest = strategy.samples.at(-1)!;
      const anchor = await findStrategyAnchor([...strategy.samples, ...(strategy.apyAnchors ?? [])], latest, target.targetTime, headerRpc, stockRpc, now);
      if (!anchor) { skipped.add(target.key); continue; }
      strategy = FinanceStrategySchema.parse({ ...strategy, apyAnchors: mergeStrategyApyAnchors(strategy, [anchor]) });
      added++;
    } catch {
      // Retain every accepted anchor, current stock and completed flow range.
      skipped.add(target.key);
      if (options.deadlineAt !== undefined && Date.now() + 5000 >= options.deadlineAt) break;
    }
  }
  return { strategy, ...(strategyApyAnchorTargets(strategy.samples, strategy.apyAnchors).length ? { anchorIssueCode: 'APY_ANCHORS_PENDING' } : {}) };
}

export function projectStrategyFlowLog(value: unknown, block: bigint): Omit<StrategyFlow, 'timestamp'> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new WorkerError('FLOW_INVALID_LOG');
  const raw = value as Record<string, unknown>;
  if (typeof raw.address !== 'string' || raw.address.toLowerCase() !== VAULT || raw.removed !== false
      || !Array.isArray(raw.topics) || raw.topics.length < 1) throw new WorkerError('FLOW_INVALID_LOG');
  const topic0 = hash(raw.topics[0]);
  const abi = topic0 === DEPOSIT ? DEPOSIT_ABI : topic0 === WITHDRAW ? WITHDRAW_ABI : null;
  if (!abi) throw new WorkerError('FLOW_UNKNOWN_EVENT');
  if(raw.topics.length!==(topic0===DEPOSIT?3:4)||bytes(raw.data,128).length!==130)throw new WorkerError('FLOW_INVALID_LOG');
  let decoded;
  try { decoded = decodeEventLog({ abi, data: bytes(raw.data, 128), topics: raw.topics.map(t => hash(t)) as [Hex, ...Hex[]], strict: true }); }
  catch { throw new WorkerError('FLOW_DECODE_FAILED'); }
  const event = decoded.args as { assets: bigint; shares: bigint };
  const blockNumber = hexQuantity(raw.blockNumber), logIndex = hexQuantity(raw.logIndex);
  if (blockNumber !== block || typeof event.assets !== 'bigint' || typeof event.shares !== 'bigint') throw new WorkerError('FLOW_INVALID_LOG');
  const blockHash = hash(raw.blockHash), transactionHash = hash(raw.transactionHash);
  return { id: `56:${VAULT}:${transactionHash}:${logIndex}`, blockNumber: String(blockNumber), blockHash,
    transactionHash, logIndex: String(logIndex), kind: topic0 === DEPOSIT ? 'Deposit' : 'Withdraw',
    assetsRaw: String(event.assets), sharesRaw: String(event.shares) };
}

export function mergeStrategySamples(previous: StrategySample[], latest: StrategySample[]): StrategySample[] {
  const newest = latest.reduce((a, b) => Date.parse(a.timestamp) >= Date.parse(b.timestamp) ? a : b);
  const cutoff = Date.parse(newest.timestamp) - 90 * 86400_000;
  const byHour = new Map<string, StrategySample>();
  for (const sample of [...previous, ...latest].filter(s => Date.parse(s.timestamp) >= cutoff && Date.parse(s.timestamp) <= Date.parse(newest.timestamp))) {
    const hour = new Date(Math.floor(Date.parse(sample.timestamp) / 3600_000) * 3600_000).toISOString();
    byHour.set(hour, sample);
  }
  return [...byHour.values()].sort((a, b) => BigInt(a.blockNumber) < BigInt(b.blockNumber) ? -1 : BigInt(a.blockNumber) > BigInt(b.blockNumber) ? 1 : 0).slice(-5000);
}

export function strategyFlowStart(previous: FinanceStrategy, targetBlock: bigint): bigint {
  return previous.flowCoverage?.complete ? BigInt(previous.flowCoverage.toBlock) + 1n : targetBlock;
}

export function reconcileStrategyFlowShares(logs:Pick<StrategyFlow,'kind'|'sharesRaw'>[],before:bigint,after:bigint){
  const net=logs.reduce((sum,flow)=>sum+(flow.kind==='Deposit'?BigInt(flow.sharesRaw):-BigInt(flow.sharesRaw)),0n);
  if(net!==after-before)throw new WorkerError('FLOW_SUPPLY_RECONCILIATION_FAILED');
}
export function mergeStrategyLogReads(groups:unknown[],from:bigint,to:bigint){
  const unique=new Map<string,Record<string,unknown>>();
  for(const group of groups){
    if(!Array.isArray(group))throw new WorkerError('FLOW_INVALID_LOG');
    for(const raw of group){
      if(!raw||typeof raw!=='object'||Array.isArray(raw))throw new WorkerError('FLOW_INVALID_LOG');
      const item=raw as Record<string,unknown>;
      if(typeof item.address!=='string'||item.address.toLowerCase()!==VAULT||!Array.isArray(item.topics)||!item.topics.length)throw new WorkerError('FLOW_INVALID_LOG');
      const block=hexQuantity(item.blockNumber);if(block<from||block>to)throw new WorkerError('FLOW_LOG_OUTSIDE_RANGE');
      const topic=hash(item.topics[0]);if(!ERC4626_TOPICS.includes(topic))continue;
      const projected=projectStrategyFlowLog(item,block),existing=unique.get(projected.id);
      if(existing){
        const old=projectStrategyFlowLog(existing,block);
        if(JSON.stringify(old)!==JSON.stringify(projected))throw new WorkerError('FLOW_CONFLICTING_LOG_READS');
      }else unique.set(projected.id,item);
    }
  }
  return [...unique.values()].sort((a,b)=>{const an=hexQuantity(a.blockNumber),bn=hexQuantity(b.blockNumber);return an<bn?-1:an>bn?1:hexQuantity(a.logIndex)<hexQuantity(b.logIndex)?-1:1;});
}
export function reconcileStrategyLogReads(groups:unknown[],from:bigint,to:bigint,before:bigint,after:bigint){
  const raw=mergeStrategyLogReads(groups,from,to);
  const flows=raw.map(item=>projectStrategyFlowLog(item,hexQuantity(item.blockNumber)));
  reconcileStrategyFlowShares(flows,before,after);
  return raw;
}

async function supplyAt(rpc: Rpc, fallback: Rpc, expected: Header) {
  const block = qty(expected.number);
  const read = async (client: Rpc) => {
    const observed = header(await client.call('eth_getBlockByNumber', [block, false]), expected.number);
    if (observed.hash !== expected.hash) throw new WorkerError('FLOW_ACCOUNTING_HASH_MISMATCH');
    return uintWord(await fixedCall(client, VAULT, 'totalSupply()', block));
  };
  try {
    return await read(rpc);
  } catch (error) {
    if (!providerUnavailable(error) || fallback === rpc) throw error;
    return read(fallback);
  }
}

/** Reuses every flow/header/receipt/accounting guard for bounded historical recovery. */
export async function collectStrategyFlows(rpc: Rpc, stock: StrategySample, previous: FinanceStrategy, now: () => Date, accountingRpc:Rpc,
  options: { sourceUrl?: NonNullable<FinanceStrategy['flowCoverage']>['sourceUrl']; maxBlocks?: number; verifyRetainedEvent?: boolean } = {}): Promise<Pick<FinanceStrategy, 'flows' | 'flowCoverage'>> {
  const maxBlocks = options.maxBlocks ?? 10_000, sourceUrl = options.sourceUrl ?? PUBLICNODE;
  if (!Number.isInteger(maxBlocks) || maxBlocks < 1 || maxBlocks > 100_000) throw new WorkerError('INVALID_LIMITS');
  if (hexQuantity(await rpc.call('eth_chainId', [])) !== 56n) throw new WorkerError('FLOW_WRONG_CHAIN');
  const evidence = async (method: string, params: unknown[]) => {
    try {
      return await rpc.call(method, params);
    } catch (error) {
      if (!providerUnavailable(error) || accountingRpc === rpc) throw error;
      return accountingRpc.call(method, params);
    }
  };

  const target = BigInt(stock.blockNumber);
  const old = previous.flowCoverage?.complete ? previous.flowCoverage : null;
  const from = strategyFlowStart(previous, target);
  if (from > target) return { flows: previous.flows, flowCoverage: previous.flowCoverage };
  let to = from + BigInt(maxBlocks - 1) < target ? from + BigInt(maxBlocks - 1) : target;
  const publicTarget = header(await evidence('eth_getBlockByNumber', [qty(target), false]), target);
  if (publicTarget.hash !== stock.blockHash) throw new WorkerError('FLOW_TARGET_HASH_MISMATCH');
  let previousBoundary:Header|null=null;
  if (old) {
    const boundary = header(await evidence('eth_getBlockByNumber', [qty(BigInt(old.toBlock)), false]), BigInt(old.toBlock));
    previousBoundary=boundary;
    if (boundary.time !== old.toTime || (old.toBlockHash&&boundary.hash!==old.toBlockHash)
      || previous.flows.some(flow => flow.blockNumber === old.toBlock && flow.blockHash !== boundary.hash)) {
      throw new WorkerError('FLOW_BOUNDARY_HASH_MISMATCH');
    }
  }
  if (old && (sourceUrl === SENTIO_BSC_RPC || options.verifyRetainedEvent)) {
    // A pruned provider can return successful empty responses. Require a known
    // retained event near this boundary before trusting another historical range.
    const sentinel = previous.flows.reduce<StrategyFlow | null>((last, flow) =>
      BigInt(flow.blockNumber) <= BigInt(old.toBlock) && (!last
        || BigInt(flow.blockNumber) > BigInt(last.blockNumber)
        || flow.blockNumber === last.blockNumber && BigInt(flow.logIndex) > BigInt(last.logIndex)) ? flow : last, null);
    if (!sentinel) throw new WorkerError('FLOW_ARCHIVE_ANCHOR_MISSING');
    if (sentinel) {
      const block = BigInt(sentinel.blockNumber);
      const raw = await rpc.call('eth_getLogs', [{ address: VAULT, fromBlock: qty(block), toBlock: qty(block), topics: [ERC4626_TOPICS] }]);
      const found = mergeStrategyLogReads([raw], block, block)
        .map(item => projectStrategyFlowLog(item, block))
        .find(item => item.transactionHash === sentinel.transactionHash && item.logIndex === sentinel.logIndex);
      // The retained baseline uses a legacy display ID. Canonical on-chain
      // identity and event fields must agree; its existing ID remains unchanged.
      if (!found || (Object.keys(found) as (keyof typeof found)[]).some(key => key !== 'id' && found[key] !== sentinel[key])) {
        throw new WorkerError('FLOW_ARCHIVE_ANCHOR_MISSING');
      }
    }
  }
  let rawLogs: unknown;
  for (let attempt = 0; attempt < 10; attempt++) {
    const topicRead=await rpc.call('eth_getLogs', [{ address: VAULT, fromBlock: qty(from), toBlock: qty(to), topics: [ERC4626_TOPICS] }]);
    const addressRead=await rpc.call('eth_getLogs', [{ address: VAULT, fromBlock: qty(from), toBlock: qty(to) }]);
    rawLogs=mergeStrategyLogReads([topicRead,addressRead],from,to);
    if (!Array.isArray(rawLogs)) throw new WorkerError('FLOW_INVALID_LOG');
    if (rawLogs.length <= 60) break;
    const boundaryLog = rawLogs[60] as Record<string, unknown>;
    const splitAt = hexQuantity(boundaryLog.blockNumber);
    if (splitAt <= from || splitAt > to) throw new WorkerError('FLOW_EVENT_LIMIT');
    to = splitAt - 1n;
  }
  if (!Array.isArray(rawLogs) || rawLogs.length > 60) throw new WorkerError('FLOW_EVENT_LIMIT');
  const ending = header(await evidence('eth_getBlockByNumber', [qty(to), false]), to);
  const rawById = new Map<string, Record<string, unknown>>();
  let recoveredFromSecondary = false;
  let logs = rawLogs.map(raw => {
    const item = raw as Record<string, unknown>;
    const parsed = projectStrategyFlowLog(raw, hexQuantity(item.blockNumber));
    if (BigInt(parsed.blockNumber) < from || BigInt(parsed.blockNumber) > to) throw new WorkerError('FLOW_LOG_OUTSIDE_RANGE');
    if (rawById.has(parsed.id)) throw new WorkerError('FLOW_DUPLICATE_LOG');
    rawById.set(parsed.id, item);
    return parsed;
  });
  // A successful log response may still omit events. Check share conservation
  // before spending the remaining budget on receipt validation or advancing coverage.
  if(old&&previousBoundary){
    const beforeSample=previous.samples.find(sample=>sample.blockNumber===old.toBlock);
    let before:bigint;
    if(beforeSample){
      if(beforeSample.blockHash!==previousBoundary.hash)throw new WorkerError('FLOW_ACCOUNTING_HASH_MISMATCH');
      before=BigInt(beforeSample.totalSupplyRaw);
    }else{
      before = await supplyAt(accountingRpc, rpc, previousBoundary);
    }
    const after = to === target ? BigInt(stock.totalSupplyRaw) : await supplyAt(accountingRpc, rpc, ending);
    try {
      reconcileStrategyFlowShares(logs,before,after);
    } catch (error) {
      if (!(error instanceof WorkerError) || error.code !== 'FLOW_SUPPLY_RECONCILIATION_FAILED') throw error;
      // Providers can return incomplete but otherwise valid log lists. On a
      // conservation mismatch, union the same bounded range from the stock
      // provider before deciding the chunk is unreconcilable.
      let topicRead: unknown, addressRead: unknown;
      try {
        topicRead = await accountingRpc.call('eth_getLogs', [{ address: VAULT, fromBlock: qty(from), toBlock: qty(to), topics: [ERC4626_TOPICS] }]);
        addressRead = await accountingRpc.call('eth_getLogs', [{ address: VAULT, fromBlock: qty(from), toBlock: qty(to) }]);
      } catch {
        throw error;
      }
      const recovered = reconcileStrategyLogReads([rawLogs, topicRead, addressRead], from, to, before, after);
      if (recovered.length > 60) throw new WorkerError('FLOW_EVENT_LIMIT');
      rawLogs = recovered;
      recoveredFromSecondary = true;
      rawById.clear();
      logs = (rawLogs as Record<string, unknown>[]).map(raw => {
        const parsed = projectStrategyFlowLog(raw, hexQuantity(raw.blockNumber));
        if (BigInt(parsed.blockNumber) < from || BigInt(parsed.blockNumber) > to) throw new WorkerError('FLOW_LOG_OUTSIDE_RANGE');
        if (rawById.has(parsed.id)) throw new WorkerError('FLOW_DUPLICATE_LOG');
        rawById.set(parsed.id, raw);
        return parsed;
      });
    }
  }
  const positions = new Set<string>();
  for (const event of logs) {
    const position = `${event.blockHash}:${event.logIndex}`;
    if (positions.has(position)) throw new WorkerError('FLOW_DUPLICATE_POSITION');
    positions.add(position);
  }
  const blockCache = new Map<string, Header>(), receiptCache = new Map<string, Record<string, unknown>>();
  for (const event of logs) {
    let blockHeader = blockCache.get(event.blockNumber);
    if (!blockHeader) {
      blockHeader = header(await evidence('eth_getBlockByNumber', [qty(BigInt(event.blockNumber)), false]), BigInt(event.blockNumber));
      blockCache.set(event.blockNumber, blockHeader);
    }
    if (blockHeader.hash !== event.blockHash) throw new WorkerError('FLOW_BLOCK_HASH_MISMATCH');
    let receipt = receiptCache.get(event.transactionHash);
    if (!receipt) {
      const value = await evidence('eth_getTransactionReceipt', [event.transactionHash]);
      if (!value || typeof value !== 'object' || Array.isArray(value)) throw new WorkerError('FLOW_RECEIPT_MISMATCH');
      receipt = value as Record<string, unknown>; receiptCache.set(event.transactionHash, receipt);
    }
    const matching = Array.isArray(receipt.logs) ? receipt.logs.filter((v: unknown) => {
      if (!v || typeof v !== 'object' || Array.isArray(v)) return false;
      const l = v as Record<string, unknown>;
      return typeof l.address === 'string' && l.address.toLowerCase() === VAULT && hexQuantity(l.logIndex) === BigInt(event.logIndex);
    }) : [];
    if (matching.length !== 1) throw new WorkerError('FLOW_RECEIPT_MISMATCH');
    const log = matching[0] as Record<string, unknown>;
    const sourceLog = rawById.get(event.id)!;
    if (hash(receipt.transactionHash) !== event.transactionHash || hash(receipt.blockHash) !== event.blockHash
        || hexQuantity(receipt.blockNumber) !== BigInt(event.blockNumber) || hexQuantity(receipt.status) !== 1n || log.removed !== false
        || hash(log.blockHash) !== event.blockHash || hash(log.transactionHash) !== event.transactionHash
        || hexQuantity(log.blockNumber) !== BigInt(event.blockNumber) || bytes(log.data, 128) !== bytes(sourceLog.data, 128)
        || !Array.isArray(log.topics) || JSON.stringify(log.topics.map(hash)) !== JSON.stringify((sourceLog.topics as unknown[]).map(hash))) {
      throw new WorkerError('FLOW_RECEIPT_MISMATCH');
    }
  }
  const endingAfter = header(await evidence('eth_getBlockByNumber', [qty(to), false]), to);
  if (endingAfter.hash !== ending.hash) throw new WorkerError('FLOW_END_BLOCK_CHANGED');
  const timed = logs.map(event => ({ ...event, timestamp: blockCache.get(event.blockNumber)!.time }));
  const startHeader = old ? null : from === to ? ending : blockCache.get(String(from)) ?? header(await evidence('eth_getBlockByNumber', [qty(from), false]), from);
  const flowsById = new Map(previous.flows.map(flow => [flow.id, flow]));
  for (const flow of timed) {
    const existing = flowsById.get(flow.id);
    if (existing && JSON.stringify(existing) !== JSON.stringify(flow)) throw new WorkerError('FLOW_CONFLICTING_ID');
    flowsById.set(flow.id, flow);
  }
  if (flowsById.size > 20_000) throw new WorkerError('FLOW_CAPACITY');
  const flows = [...flowsById.values()].sort((a, b) => BigInt(a.blockNumber) < BigInt(b.blockNumber) ? -1 : BigInt(a.blockNumber) > BigInt(b.blockNumber) ? 1 : BigInt(a.logIndex) < BigInt(b.logIndex) ? -1 : BigInt(a.logIndex) > BigInt(b.logIndex) ? 1 : a.id.localeCompare(b.id));
  return { flows, flowCoverage: { fromBlock: old?.fromBlock ?? String(from), toBlock: String(to), toBlockHash:ending.hash,
    fromTime: old?.fromTime ?? startHeader!.time, toTime: ending.time, observedAt: now().toISOString(), sourceUrl,
    sourceUrls:[...new Set<NonNullable<FinanceStrategy['flowCoverage']>['sourceUrl']>([...(old?.sourceUrls??(old?[old.sourceUrl]:[])),sourceUrl,...(recoveredFromSecondary?[BLAST] as const:[])])], complete: true } };
}

export async function collectPublicStrategy(previous?: FinanceStrategy, rpcOverrides: { stockRpc?: Rpc; liveStockRpc?: Rpc; flowRpc?: Rpc; flowSourceUrl?: NonNullable<FinanceStrategy['flowCoverage']>['sourceUrl']; anchorStockRpc?: Rpc; anchorHeaderRpc?: Rpc; maxApyAnchors?: number; now?: () => Date; deadlineAt?: number } = {}): Promise<{ strategy: FinanceStrategy; flowIssueCode?: string; anchorIssueCode?: string }> {
  const prior = FinanceStrategySchema.parse(previous ?? baseline());
  const now = rpcOverrides.now ?? (() => new Date());
  const limits = { maxRequests: 50, maxSeconds: 60, timeoutSeconds: 5,
    maxResponseBytes: 1_000_000, minIntervalMs: 350, deadlineAt: rpcOverrides.deadlineAt };
  const stockRpc = rpcOverrides.stockRpc ?? new FetchRpc(BLAST, limits);
  const liveStockRpc = rpcOverrides.liveStockRpc ?? (rpcOverrides.stockRpc ? undefined : new FetchRpc(PUBLICNODE, limits));
  let sample: StrategySample;
  try {
    sample = liveStockRpc ? await stockSample(liveStockRpc, now, undefined, PUBLICNODE) : await stockSample(stockRpc, now);
  } catch (error) {
    if (!liveStockRpc || !providerUnavailable(error)) throw error;
    sample = await stockSample(stockRpc, now);
  }
  const flowLimits = { maxRequests: 200, maxSeconds: 60, timeoutSeconds: 5,
    maxResponseBytes: 2_000_000, minIntervalMs: 125, deadlineAt: rpcOverrides.deadlineAt };
  const flows: { url: NonNullable<FinanceStrategy['flowCoverage']>['sourceUrl']; rpc: Rpc }[] = rpcOverrides.flowRpc
    ? [{ url: rpcOverrides.flowSourceUrl ?? PUBLICNODE, rpc: rpcOverrides.flowRpc }]
    : [
      { url: SENTIO_BSC_RPC, rpc: new StrategyArchiveRpc(new FetchRpc(SENTIO_BSC_RPC, flowLimits), true) },
      { url: PUBLICNODE, rpc: new FetchRpc(PUBLICNODE, flowLimits) },
      { url: POCKET_BSC_RPC, rpc: new StrategyArchiveRpc(new FetchRpc(POCKET_BSC_RPC,
        { ...flowLimits, minIntervalMs: 450 }), true, 500n) },
    ];
  let source = 0;
  const previousHead=prior.samples.reduce((latest,current)=>BigInt(current.blockNumber)>BigInt(latest.blockNumber)?current:latest,prior.samples[0]??sample);
  if(BigInt(sample.blockNumber)<BigInt(previousHead.blockNumber)||Date.parse(sample.timestamp)<Date.parse(previousHead.timestamp))throw new WorkerError('STRATEGY_HEAD_BEHIND');
  if(sample.blockNumber===previousHead.blockNumber&&sample.blockHash!==previousHead.blockHash)throw new WorkerError('STRATEGY_BLOCK_CHANGED');
  let strategy = FinanceStrategySchema.parse({ ...prior, samples: mergeStrategySamples(prior.samples, [sample]) });
  let flowIssueCode: string | undefined;
  try {
    // A provider interruption can leave more than one hourly range behind.
    // Reuse the same finite RPC/time budgets for at most two contiguous ranges.
    for (let range = 0; range < 2; range++) {
      const before = strategy.flowCoverage?.toBlock;
      let flow: Pick<FinanceStrategy, 'flows' | 'flowCoverage'>;
      for (;;) {
        const { rpc, url } = flows[source]!;
        try {
          flow = await collectStrategyFlows(rpc, sample, strategy, now, stockRpc, {
            sourceUrl: url, verifyRetainedEvent: !rpcOverrides.flowRpc,
          });
          break;
        } catch (error) {
          if (source + 1 >= flows.length || !providerUnavailable(error)) throw error;
          source++;
        }
      }
      strategy = FinanceStrategySchema.parse({ ...strategy, ...flow });
      if (!flow.flowCoverage || flow.flowCoverage.toBlock === before
        || BigInt(flow.flowCoverage.toBlock) >= BigInt(sample.blockNumber)) break;
    }
  } catch (error) {
    // A later bounded range failure must retain an earlier validated range.
    flowIssueCode = asCode(error);
  }
  const anchors = await collectStrategyApyAnchors(strategy, {
    stockRpc: rpcOverrides.anchorStockRpc ?? rpcOverrides.stockRpc,
    headerRpc: rpcOverrides.anchorHeaderRpc ?? rpcOverrides.flowRpc,
    maxAnchors: rpcOverrides.maxApyAnchors, now, deadlineAt: rpcOverrides.deadlineAt,
  });
  return { ...anchors, ...(flowIssueCode ? { flowIssueCode } : {}) };
}
