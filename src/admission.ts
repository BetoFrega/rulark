// The limit of requests of a person who signed in, asked after the checks of who asks and before the rest of what the request wants from the database.

// The web app of a person and their agents together have a count each, so that an agent in a loop never keeps its person out.
export const LIMITS = { web: 60, agents: 120 } as const;
export type Caller = keyof typeof LIMITS;

// Counts this request of the person and answers the seconds they have to wait, or 0 to accept it; the entry provides it.
export type LimitPerson = (userId: string, caller: Caller) => Promise<number>;

export interface Refusal {
  message: string;
  headers: Record<string, string>;
}

const SOURCE = { web: "from each person in the web app", agents: "from all the agents of a person together" } as const;

export async function refusalOf(limit: LimitPerson | undefined, userId: string, caller: Caller): Promise<Refusal | undefined> {
  const wait = await limit?.(userId, caller);
  if (!wait) return undefined;
  const message = `Rulark accepts ${LIMITS[caller]} requests a minute ${SOURCE[caller]}. Nothing was changed. Try again in ${wait} ${wait === 1 ? "second" : "seconds"}.`;
  return { message, headers: { "retry-after": String(wait) } };
}
