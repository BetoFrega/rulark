import { SpaceFrozen } from "./frozen";
import { InvalidInvite, SpaceFull } from "./invites";
import { InvalidMember } from "./members";
import { NoSpace, SpaceBlocked } from "./no-space";
import { InvalidProduct } from "./products";
import { NotInSpace } from "./reach";
import { MissingRole } from "./roles";
import { InvalidRule, MalformedRuleId, MarkedForRefinement, NothingToApprove, OutdatedPage, PendingChanged, QuestionAsked, RuleNotFound } from "./rules";
import { InvalidSpaceName } from "./space-name";

// Every error of the core that a caller tells from the others by its class. A call to a Durable Object loses the class of what it
// throws, so a refusal travels as data.
export const refusalClasses = {
  InvalidInvite, InvalidMember, InvalidProduct, InvalidRule, InvalidSpaceName, MalformedRuleId, MarkedForRefinement, MissingRole, NoSpace, NothingToApprove, NotInSpace, OutdatedPage, PendingChanged, QuestionAsked, RuleNotFound, SpaceBlocked, SpaceFrozen, SpaceFull,
};

export interface Refusal {
  kind: keyof typeof refusalClasses;
  message: string;
  // What the error says besides the message, such as the field to correct.
  details: object;
}

// Undefined for a fault, which is thrown on.
export function asRefusal(error: unknown): Refusal | undefined {
  const [kind] = Object.entries(refusalClasses).find(([, of]) => error instanceof Error && error.constructor === of) ?? [];
  return kind === undefined ? undefined : { kind: kind as Refusal["kind"], message: (error as Error).message, details: { ...(error as Error) } };
}

export function errorOf({ kind, message, details }: Refusal): Error {
  return Object.setPrototypeOf(Object.assign(new Error(message), details), refusalClasses[kind].prototype);
}
