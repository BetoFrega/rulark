// How many members this instance lets a space have, by its id; null for no limit. It differs by instance, so the Worker
// entry passes it in (ADR 0008). A Rulark that passes none limits nothing.
export type MemberLimit = (space: number) => number | null;

export const spaceFullText = (most: number) => `This space is full: it takes at most ${most} people. More people need the paid plan, which is not for sale yet.`;
