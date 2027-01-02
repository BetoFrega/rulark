// The limit of requests of each person on Workers: one Durable Object per person, so that the requests count together
// whatever the Cloudflare location they reach, which the rate limit binding does not do.

export const PERSON_LIMIT = 60;
const WINDOW_MS = 60_000;

interface Storage {
  get<T>(key: string): Promise<T | undefined>;
  put(key: string, value: unknown): Promise<void>;
  setAlarm(at: number): Promise<void>;
  deleteAll(): Promise<void>;
}

export interface PersonLimitNamespace {
  idFromName(name: string): unknown;
  get(id: never, options: { locationHint: "enam" }): { fetch(url: string): Promise<Response> };
}

// The runtime runs one request at a time through the read and the write, so two at the same moment cannot both take the last place.
export class PersonLimit {
  constructor(private readonly state: { storage: Storage }) {}

  // The answer is the number of seconds until the person may send a request again: 0 when this one is accepted.
  async fetch(): Promise<Response> {
    const now = Date.now();
    const recent = ((await this.state.storage.get<number[]>("accepted")) ?? []).filter((at) => at > now - WINDOW_MS);
    // A refused request takes no place, or an agent in a loop would never be accepted again.
    if (recent.length >= PERSON_LIMIT) return new Response(String(Math.ceil((recent[0]! + WINDOW_MS - now) / 1000)));
    await this.state.storage.put("accepted", [...recent, now]);
    // A minute after the last accepted request nothing here counts, so nothing is kept about the person.
    await this.state.storage.setAlarm(now + WINDOW_MS);
    return new Response("0");
  }

  async alarm(): Promise<void> {
    await this.state.storage.deleteAll();
  }
}

// The object stays where its first request puts it, and the pages on D1 count from the eastern United States (src/space-object.ts).
export function limitByPerson(namespace: PersonLimitNamespace) {
  return async (userId: string) => Number(await (await namespace.get(namespace.idFromName(userId) as never, { locationHint: "enam" }).fetch("https://person-limit/")).text());
}
