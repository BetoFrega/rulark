import { InvalidRule } from "./rules";

// A space whose deletion is scheduled refuses every change (RULARK-055).
export class SpaceFrozen extends InvalidRule {
  constructor(deletesAt: Date) {
    super(`This space is being deleted on ${deletesAt.toISOString().slice(0, 10)}, so it takes no changes. A person who administers it can cancel the deletion.`);
  }
}
