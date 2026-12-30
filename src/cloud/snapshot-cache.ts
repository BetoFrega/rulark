import type { Snapshot } from "./public-rules";

// Where the public Rules wait between reads, so that visitors do not wake the database on each request (RULARK-210).
export interface SnapshotCache {
  get(): Promise<Snapshot | undefined>;
  put(snapshot: Snapshot): Promise<void>;
}

export const MAX_AGE_SECONDS = 60 * 60;

export const isFresh = (snapshot: Snapshot, now: Date): boolean => now.getTime() - Date.parse(snapshot.readAt) < MAX_AGE_SECONDS * 1000;

// The instance's memory, and in front of the database Cloudflare's cache of the location, which all instances there share.
// key: an address of this Worker. Visitors cannot read the entry: their requests reach the Worker, never its cache.
export function edgeCache(key: string): SnapshotCache {
  let held: Snapshot | undefined;
  // Node has no such cache.
  const shared = () => (globalThis as { caches?: { default?: Cache } }).caches?.default;
  return {
    async get() {
      if (held && isFresh(held, new Date())) return held;
      const found = await shared()?.match(key);
      if (found) held = (await found.json()) as Snapshot;
      return held;
    },
    async put(snapshot) {
      held = snapshot;
      await shared()?.put(key, new Response(JSON.stringify(snapshot), { headers: { "content-type": "application/json", "cache-control": `max-age=${MAX_AGE_SECONDS}` } }));
    },
  };
}
