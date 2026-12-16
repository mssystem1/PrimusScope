import { z } from 'zod';

export const BSC_TASK_CONTRACT = '0x7be04e0a97bd34abbf510d963d55b6b89c37673d';
const hash = z.string().regex(/^0x[0-9a-f]{64}$/);
const instant = z.iso.datetime({ precision: 3 });
const anchor = z.object({ block: z.string().regex(/^[1-9][0-9]{0,11}$/), hash, time: instant }).strict();
export type RequestAnchor = z.infer<typeof anchor>;
const request = z.object({
  taskId: hash,
  time: instant,
  id: z.string().regex(new RegExp(`^56:${BSC_TASK_CONTRACT}:0x[0-9a-f]{64}:[0-9]{1,10}$`)),
}).strict();
export const BscRequestIndexSchema = z.object({
  version: z.literal(1),
  contract: z.literal(BSC_TASK_CONTRACT),
  from: anchor,
  to: anchor,
  requests: z.array(request),
}).strict().refine(value =>
  BigInt(value.from.block) <= BigInt(value.to.block) && value.from.time <= value.to.time &&
  value.requests.every(item => value.from.time <= item.time && item.time <= value.to.time) &&
  new Set(value.requests.map(item => item.id)).size === value.requests.length,
);
export type BscRequestIndex = z.infer<typeof BscRequestIndexSchema>;
