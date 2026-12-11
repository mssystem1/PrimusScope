import { DecimalStringSchema, IsoTimestampSchema, MAX_NETWORK_EVENTS, Sha256Schema } from '@primusscope/api-schema';
import { MAX_BLOB_PUBLICATION_BYTES } from '@primusscope/storage/publication';
import { z } from 'zod';

export const ServingModeSchema = z.enum(['recorded_observations', 'indexed_observations']);
export type ServingMode = z.infer<typeof ServingModeSchema>;

const nullableTime = IsoTimestampSchema.nullable();
export const PublicIndexerDomainStatusSchema = z.object({
  domain: z.enum(['finance', 'network']), chainId: z.union([z.literal(56), z.literal(8453)]),
  fromBlock: DecimalStringSchema, toBlock: DecimalStringSchema, nextBlock: DecimalStringSchema,
  toTime: IsoTimestampSchema, observedAt: IsoTimestampSchema, quarantined: z.boolean(),
  lastAttemptAt: nullableTime, lastSuccessAt: nullableTime,
  lastOutcome: z.enum(['idle', 'advanced', 'failed']).nullable(),
  lastErrorCode: z.string().regex(/^[A-Z][A-Z0-9_]{0,63}$/).nullable(),
  targetFinalizedBlock: DecimalStringSchema.nullable(), sourceAsOf: nullableTime,
  lagBlocks: DecimalStringSchema.nullable(), asObservedAt: nullableTime,
  retryAfterSeconds: z.number().int().min(0).max(86400).nullable(), nextRetryAt: nullableTime,
  stale: z.boolean(),
}).strict();

const CollectorFailurePublicSchema = z.object({
  failedAt: IsoTimestampSchema,
  code: z.enum(['CAPACITY_EXCEEDED', 'DATABASE_UNAVAILABLE', 'SOURCE_UNAVAILABLE', 'PUBLICATION_CONFLICT',
    'LEASE_BUSY', 'LEASE_LOST', 'NOT_INITIALIZED', 'INVALID_PUBLICATION', 'COLLECTION_FAILED']),
}).strict();

export const PublicIndexerStatusSchema = z.object({
  mode: ServingModeSchema, storage: z.enum(['bundled_snapshot', 'local_sqlite', 'hosted_postgres', 'hosted_blob']),
  publication: z.enum(['available', 'quarantined', 'empty']), snapshotId: Sha256Schema.nullable(),
  continuousWorker: z.literal(false), domains: z.array(PublicIndexerDomainStatusSchema).max(2),
  collectionMode: z.enum(['manual', 'scheduled']).optional(),
  intervalMinutes: z.number().int().min(5).max(1440).nullable().optional(),
  lastRunUrl: z.string().regex(/^https:\/\/github\.com\/mssystem1\/PrimusScope\/actions\/runs\/[0-9]+$/).nullable().optional(),
  recovery: z.object({
    source: z.enum(['process_cache', 'bundled_snapshot']), issue: z.literal('PRIMARY_STORE_UNAVAILABLE'),
  }).strict().optional(),
  historical: z.boolean().optional(),
  collectorFailure: CollectorFailurePublicSchema.nullable().optional(),
  capacity: z.object({
    publicationBytes: z.number().int().nonnegative(), publicationLimitBytes: z.literal(MAX_BLOB_PUBLICATION_BYTES),
    networkEvents: z.number().int().nonnegative(), networkEventLimit: z.literal(MAX_NETWORK_EVENTS),
  }).strict().optional(),
}).strict();
export type PublicIndexerStatus = z.infer<typeof PublicIndexerStatusSchema>;
