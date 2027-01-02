// The limit of requests of each person on Workers: one Durable Object for a person's web app and one for their agents, so
// that the requests count together whatever the Cloudflare location they reach, which the rate limit binding does not do.
import { type Caller, LIMITS, type LimitPerson } from "../admission";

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
  async fetch(request: Request | string): Promise<Response> {
    const caller = new URL(typeof request === "string" ? request : request.url).pathname.slice(1) as Caller;
    // While a deploy rolls out, the caller may be of the version before, which names none: it counts as the web app.
    const max = LIMITS[caller] ?? LIMITS.web;
    const now = Date.now();
    const recent = ((await this.state.storage.get<number[]>("accepted")) ?? []).filter((at) => at > now - WINDOW_MS);
    // A refused request takes no place, or an agent in a loop would never be accepted again.
    if (recent.length >= max) return new Response(String(Math.ceil((recent[0]! + WINDOW_MS - now) / 1000)));
    await this.state.storage.put("accepted", [...recent, now]);
    // A minute after the last accepted request nothing here counts, so nothing is kept about the person.
    await this.state.storage.setAlarm(now + WINDOW_MS);
    return new Response("0");
  }

  async alarm(): Promise<void> {
    await this.state.storage.deleteAll();
  }
}

// The object of a person is in the eastern United States, next to D1, as every space is: only the first call to an
// object places it, and it stays there.
export function limitByPerson(namespace: PersonLimitNamespace): LimitPerson {
  return async (userId, caller) => {
    // The web app keeps the object named by the person alone.
    const name = caller === "web" ? userId : `${caller}:${userId}`;
    const person = namespace.get(namespace.idFromName(name) as never, { locationHint: "enam" });
    return Number(await (await person.fetch(`https://person-limit/${caller}`)).text());
  };
}
