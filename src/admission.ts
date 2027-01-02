// The limit of requests of a person who signed in, asked after the checks of who asks and before the rest of what the request wants from the database.

// Counts this request of the person and answers the seconds they have to wait, or 0 to accept it; the entry provides it.
export type LimitPerson = (userId: string) => Promise<number>;

export interface Refusal {
  message: string;
  headers: Record<string, string>;
}

export async function refusalOf(limit: LimitPerson | undefined, userId: string): Promise<Refusal | undefined> {
  const wait = await limit?.(userId);
  if (!wait) return undefined;
  const message = `Rulark accepts 60 requests a minute from each person, counting their agents. Nothing was changed. Try again in ${wait} ${wait === 1 ? "second" : "seconds"}.`;
  return { message, headers: { "retry-after": String(wait) } };
}
