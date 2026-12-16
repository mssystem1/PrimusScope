import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
import { SQLiteStore, StorageError } from '@primusscope/storage';
import type {PublicationStore} from '@primusscope/storage/postgres';
import type { HostedPublication } from '@primusscope/storage/publication';
import type { FinanceStrategy } from '@primusscope/api-schema';
import { runOnce, DEFAULT_SCAN_LIMITS, type ScanLimits } from './indexer';
import { CurlRpc, DEFAULT_RPC_LIMITS, type Rpc } from './rpc';
import { sourceFor, WorkerError, type Domain } from './registry';

type HostedOptions = {
  store: PublicationStore;
  /** Blob commits both domains once; failed jobs keep the previous publication. */
  commitOnce?:boolean;
  collector: HostedPublication['collector'];
  limits?: ScanLimits;
  rpcFor?: (domain: Domain) => Rpc;
  runDomain?: typeof runOnce;
  collectStrategy?: (previous?:FinanceStrategy)=>Promise<{strategy:FinanceStrategy;flowIssueCode?:string;anchorIssueCode?:string}>;
  onProgress?: (phase: string, report?: { domain: string; outcome: string; code?: string | null; remainingBlocks?: string | null }) => void;
};

function stagePublication(initial: HostedPublication): HostedPublication {
  const { snapshot } = initial;
  return {
    ...initial,
    snapshot: {
      ...snapshot,
      finance: { ...snapshot.finance, events: [] },
      network: { ...snapshot.network, events: [] },
    },
  };
}

function appendStagedHistory(initial: HostedPublication, staged: HostedPublication): HostedPublication {
  const previous = initial.snapshot, next = staged.snapshot;
  const snapshotId = previous.snapshotId === next.snapshotId ? previous.snapshotId
    : createHash('sha256').update('primusscope-append-v1:').update(previous.snapshotId).update(next.snapshotId).digest('hex');
  // Blob validates the complete union, including cross-range event identity,
  // checkpoint consistency and capacity, before swapping the fenced root.
  return {
    ...staged,
    snapshot: {
      ...next,
      snapshotId,
      finance: { ...next.finance, events: previous.finance.events.concat(next.finance.events) },
      network: { ...next.network, events: previous.network.events.concat(next.network.events) },
    },
  };
}

/** Reuse the validated reducer for new ranges without rewriting the retained archive per chunk. */
export async function collectHosted(options: HostedOptions) {
  const acquire=()=>options.store.acquireLease('collector:' + randomUUID());
  let token:string|null;
  try{token=await acquire();}catch(error){
    // Blob admission reads immutable archive parts before writing the lease.
    // One failed cold read can reuse verified parts without repeating any work.
    if(!options.commitOnce||!(error instanceof StorageError)||error.code!=='SOURCE_UNAVAILABLE')throw error;
    token=await acquire();
  }
  if (!token) return { outcome: 'busy', code: 'LEASE_BUSY', reports: [] };
  let directory: string | undefined;
  let local: SQLiteStore | undefined;
  try {
    const initial = options.commitOnce && options.store.takeLeasedState
      ? options.store.takeLeasedState(token)
      : await options.store.read();
    if (!initial) throw new StorageError('NOT_INITIALIZED');
    options.onProgress?.('publication_loaded');
    directory = await mkdtemp(join(tmpdir(), 'primusscope-collector-'));
    local = new SQLiteStore(join(directory, 'job.sqlite'), { publicationMaxBytes: options.store.publicationMaxBytes, ephemeral:options.commitOnce===true });
    local.restorePublication(options.commitOnce ? stagePublication(initial.publication) : initial.publication);
    options.onProgress?.('reducer_ready');
    let revision = initial.revision;
    const reports = [];
    for (const domain of ['finance', 'network'] as const) {
      await options.store.renewLease(token);
      try {
        const rpc = options.rpcFor?.(domain) ?? new CurlRpc(sourceFor(domain, initial.publication.snapshot).endpoint,
          { ...DEFAULT_RPC_LIMITS, maxRequests: 600, maxSeconds: 240 });
        const report = await (options.runDomain ?? runOnce)(local, rpc, domain, options.limits ??
          { ...DEFAULT_SCAN_LIMITS, maxBlocks: 10_000, chunkSize: domain === 'finance' ? 10_000 : 5000 });
        reports.push(report);
        options.onProgress?.('domain_finished', report);
      } catch (error) {
        reports.push({ domain, outcome: 'failed', code: error instanceof StorageError || error instanceof WorkerError
          ? error.code : 'INDEXER_FAILED' });
      }
      if(domain==='finance'&&options.collectStrategy&&!local.getCheckpoint('finance').quarantined){
        const firstStrategyReport = reports.length;
        const strategyLease=local.acquireLease('finance','strategy',240000);
        if(strategyLease)try{
          const previous = local.readSnapshot().finance.strategy;
          const result=await options.collectStrategy(previous);
          local.recordStrategy(strategyLease.token,result.strategy);
          if (options.commitOnce) {
            const through = result.strategy.flowCoverage?.toBlock;
            const target = result.strategy.samples.at(-1)?.blockNumber;
            const advanced = through !== undefined && through !== previous?.flowCoverage?.toBlock;
            const lag = through && target ? BigInt(target) - BigInt(through) : null;
            reports.push({
              domain: 'strategy',
              outcome: result.flowIssueCode ? 'failed' : advanced ? 'advanced' : 'idle',
              code: result.flowIssueCode ?? null,
              remainingBlocks: lag === null ? null : String(lag > 0n ? lag : 0n),
              committedRanges: advanced ? 1 : 0,
            });
          } else if(result.flowIssueCode)reports.push({domain:'strategy',outcome:'failed',code:result.flowIssueCode});
          if(result.anchorIssueCode)reports.push({domain:'strategy',outcome:'idle',code:result.anchorIssueCode});
        }catch(error){reports.push({domain:'strategy',outcome:'failed',code:error instanceof WorkerError||error instanceof StorageError?error.code:'STRATEGY_COLLECTION_FAILED'});}
        finally{local.releaseLease(strategyLease.token);}
        for (const report of reports.slice(firstStrategyReport)) options.onProgress?.('strategy_finished', report);
      }
      // Also publish safe failed-run status and completed ranges; never conceal quarantine.
      if(!options.commitOnce){const publication=local.exportPublication(options.collector);await options.store.renewLease(token);revision = await options.store.publish(token, revision, publication);}
      if (['finance','network'].some(domain=>local!.getCheckpoint(domain as Domain).quarantined)) break;
    }
    if (options.commitOnce) {
      const staged = local.exportPublication(options.collector);
      const publication = appendStagedHistory(initial.publication, staged);
      options.onProgress?.('publishing');
      await options.store.renewLease(token);
      revision = await options.store.publish(token, revision, publication);
      options.onProgress?.('publication_committed');
    }
    return { outcome: reports.some(r => r.outcome === 'failed') ? 'partial' : 'completed', revision, reports };
  } finally {
    local?.close();
    if (directory) await rm(directory, { recursive: true, force: true });
    try { await options.store.releaseLease(token); } catch { /* An expired owner cannot remove its successor. */ }
  }
}
