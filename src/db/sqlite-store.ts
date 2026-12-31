// A space's object runs one transaction at a time, so there is nothing to lock.
export const lockRows = <T>(query: T): T => query;

export async function takeProductsTurn(): Promise<void> {}

export async function takeKeyTurn(): Promise<void> {}

// The clock of the Worker. It differs between statements, so whoever writes one instant twice asks once.
export const now = (): Date => new Date();

export const fromNow = (milliseconds: number): Date => new Date(Date.now() + milliseconds);

// D1 has no interactive transaction: a batch is one.
export async function together(db: unknown, writes: (q: unknown) => unknown[]): Promise<void> {
  await (db as { batch: (queries: unknown[]) => Promise<unknown> }).batch(writes(db));
}
