/**
 * A miniature of Nimbus's `sync/types.ts`: the two interfaces, one optional member each. Written
 * here, because the real file is AGPL-3.0-only; the member names are what the checks compare.
 */
export const SYNC_TYPES = [
  "export interface SyncResult {",
  "  cursor: string | null;",
  "  itemsUpserted: number;",
  "  itemsDeleted: number;",
  "  bytesTransferred?: number;",
  "}",
  "export interface Syncable {",
  "  readonly serviceId: string;",
  "  readonly defaultIntervalMs: number;",
  "  sync(ctx: SyncContext, cursor: string | null): Promise<SyncResult>;",
  "  fetchOne?(ctx: SyncContext, url: string): Promise<FetchOneResult>;",
  "}",
].join("\n");
