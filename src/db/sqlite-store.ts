// A space's object runs one transaction at a time, so there is nothing to lock.
export const lockRows = <T>(query: T): T => query;

export async function takeProductsTurn(): Promise<void> {}

export async function takeKeyTurn(): Promise<void> {}
