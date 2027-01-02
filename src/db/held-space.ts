import type { Db } from "./client";

// The space that a Durable Object holds, for one request on it. The core gets only connections, and finds the rest by them.
export interface HeldSpace {
  space: number;
  // The database of the space, and the one the spaces share.
  own: Db;
  shared: Db;
  // Throws once something changed in the transaction, when the space takes no changes. It asks this before it writes to shared.
  refuseChanges: () => void;
  // For what may happen only once the transaction is committed.
  after: (step: () => Promise<void>) => void;
  // Removes the repository of a product of another space, unless the product has another one by then.
  dropRepository: (space: number, product: number, name: string) => Promise<void>;
}

const held = new WeakMap<object, HeldSpace>();

// Each request has connections of its own.
export function holdSpace(space: HeldSpace): void {
  held.set(space.own, space);
  held.set(space.shared, space);
}

export function heldBy(connection: object): HeldSpace {
  const found = held.get(connection);
  if (!found) throw new Error("This connection holds no space.");
  return found;
}
