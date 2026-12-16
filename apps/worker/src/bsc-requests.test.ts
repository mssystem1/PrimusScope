import { describe, expect, it, vi } from 'vitest';
import { encodeAbiParameters, encodeEventTopics, type Hex } from 'viem';
import { bscRequestSource, scanBscRequestRange } from './bsc-requests';
import { NETWORK_ABI, UPGRADED_TOPIC } from './registry';

const address = bscRequestSource.contracts[0]!.address;
const hash = ('0x' + '1'.repeat(64)) as Hex;
const taskId = ('0x' + '2'.repeat(64)) as Hex;
const log = {
  address, blockNumber: '0xb', blockHash: hash, transactionHash: hash, logIndex: '0x0', removed: false,
  topics: encodeEventTopics({ abi: NETWORK_ABI, eventName: 'SubmitTask', args: {
    submitter: '0x1111111111111111111111111111111111111111',
  } }),
  data: encodeAbiParameters([{ type:'bytes32' }, { type:'string' }, { type:'address[]' }, { type:'uint64' }],
    [taskId, 'internal-template', [], 0n]),
};

function rpc(logs: unknown[], receiptLogs = logs) {
  return { requestsMade: 0, call: vi.fn(async (method: string) => {
    if (method === 'eth_getLogs') return logs;
    if (method === 'eth_getBlockByNumber') return { number:'0xb', hash, parentHash:hash, timestamp:'0x690aa000' };
    if (method === 'eth_getTransactionReceipt') {
      return { blockNumber:'0xb', blockHash:hash, transactionHash:hash, status:'0x1', logs:receiptLogs };
    }
    throw new Error('unexpected RPC');
  }) };
}

describe('BSC request indexing', () => {
  it('keeps only a receipt-checked task ID, log ID and canonical block time', async () => {
    const source = rpc([log]);
    const requests = await scanBscRequestRange(source, 10n, 20n);
    expect(requests).toEqual([{ taskId, id:`56:${address}:${hash}:0`, time:new Date(0x690aa000 * 1000).toISOString() }]);
    expect(source.call).toHaveBeenCalledWith('eth_getTransactionReceipt', [hash]);
  });

  it('rejects incompatible intervals and missing receipt evidence', async () => {
    await expect(scanBscRequestRange(rpc([{...log, topics:[UPGRADED_TOPIC]}]), 10n, 20n))
      .rejects.toThrow('IMPLEMENTATION_UPGRADE_IN_RANGE');
    await expect(scanBscRequestRange(rpc([log], []), 10n, 20n)).rejects.toThrow('RECEIPT_MISMATCH');
  });
});
