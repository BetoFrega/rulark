// The limit of members that this instance sets on a space, by its id. It differs by instance, so the Worker entry
// passes it in (ADR 0008). A Rulark that passes none limits nothing.
export type MemberLimit = (space: number) => SpaceLimit;

// more: what a full space is told about taking more people, which only the instance knows. most: null for no limit.
export type SpaceLimit = { most: number; more: string } | { most: null };

export const peopleText = (count: number) => (count === 1 ? "1 person" : `${count} people`);

export const spaceFullText = ({ most, more }: Extract<SpaceLimit, { most: number }>) => `This space is full: it takes at most ${peopleText(most)}.${more && ` ${more}`}`;
