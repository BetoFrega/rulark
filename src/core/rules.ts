import { and, asc, eq, inArray, isNull, like, max, ne, or, type SQL, sql } from "drizzle-orm";
import type { PgUpdateSetSource } from "drizzle-orm/pg-core";
import type { Tx } from "../db/client";
import { among, inChunks, lockRows, now, takeKeyTurn } from "#store";
import { asWords, citedIds } from "./citations";
import { approvalWithdrawals, deltaTakes, origins, places, priorities, products, requests, ruleMoves, rules, ruleVersions, versionQuestions, type withdrawalOutcomes, type WithdrawalLimit } from "#space-tables";
import { type Evidence, isMerged, loadEvidence, type Marks, marksOf } from "./marks";
import { findProduct, type Product } from "./products";
import { SEALED, type SpaceDb, type SpaceTx, type Texts, transaction } from "./texts";

export const ruleStatuses = ["pending", "approved"] as const;
export type RuleStatus = (typeof ruleStatuses)[number];

// Where a Rule is: among the active Rules, or set aside.
export { places };
export type Place = (typeof places)[number];

// How an action reached Rulark.
export { origins, requests };
export type Origin = (typeof origins)[number];

// Who does an action, and how.
export interface Actor {
  by: string;
  via: Origin;
}

// How soon the Rule should be built.
export { priorities };
export type Priority = (typeof priorities)[number];

export interface Question {
  id: number;
  reason: string;
  askedBy: string;
  askedVia: Origin | null;
  askedAt: Date;
  // All three are null while the question is open.
  answer: string | null;
  answeredBy: string | null;
  answeredVia: Origin | null;
  answeredAt: Date | null;
}

export interface Move {
  to: Place;
  reason: string;
  movedBy: string;
  movedVia: Origin | null;
  movedAt: Date;
}

// Someone taking a Delta. fromVersion is null for a Delta that starts from nothing; releasedAt is null while held.
export interface Take {
  fromVersion: number | null;
  toVersion: number;
  takenBy: string;
  takenVia: Origin | null;
  takenAt: Date;
  releasedBy: string | null;
  releasedVia: Origin | null;
  releasedAt: Date | null;
  releaseReason: string | null;
  // The address of the pull request that builds the Delta, once someone recorded it.
  pullRequest: string | null;
  // Who recorded it last.
  pullRequestBy: string | null;
  pullRequestVia: Origin | null;
}

// A person taking back an approval of a version. The history keeps the approval it took back.
export interface ApprovalWithdrawal {
  approvedAt: Date;
  approvedBy: string;
  withdrawnAt: Date;
  withdrawnBy: string;
  reason: string;
  // Null while the version waits for approval again.
  outcome: (typeof withdrawalOutcomes)[number] | null;
}

export interface RuleVersion {
  number: number;
  sentence: string;
  examples: string[];
  reason: string | null;
  createdAt: Date;
  createdBy: string | null;
  createdVia: Origin | null;
  // The approval in effect: null while it is withdrawn, and the latest one after the version is approved again.
  approvedAt: Date | null;
  approvedBy: string | null;
  // Why this version changes the approved one; the reason above says why the Rule exists.
  changeReason: string | null;
  // A withdrawn version was pending and nobody approved it, or its approval was withdrawn before. It stays in the history.
  withdrawnAt: Date | null;
  withdrawnBy: string | null;
  withdrawnVia: Origin | null;
  withdrawnReason: string | null;
  // A replaced version was pending, and questioned or approved before, when a new version took its place. It stays in the history.
  replacedAt: Date | null;
  // Oldest first.
  approvalWithdrawals: ApprovalWithdrawal[];
  questions: Question[];
}

export interface Rule {
  // The prefix of its product and its number in it, as SHOP-001.
  id: string;
  product: Product;
  area: string;
  // The id of the Rule this one derives from, or null.
  derivedFrom: string | null;
  status: RuleStatus;
  place: Place;
  priority: Priority;
  // Both null when nobody set the priority, or did before Rulark kept this.
  priorityBy: string | null;
  priorityVia: Origin | null;
  // Who marked the Rule for refinement, or null while it is not marked.
  refinement: { by: string; via: Origin | null } | null;
  // The version in effect.
  approved: RuleVersion | null;
  // The latest approved version while it is not in effect yet: newer than the one in effect, if any.
  waiting: RuleVersion | null;
  // The Rules the waiting version cites that have no version in effect.
  waitingFor: string[];
  pending: RuleVersion | null;
  // True once any version was approved, also when every approval is withdrawn now.
  wasApproved: boolean;
  // Oldest first.
  moves: Move[];
  takes: Take[];
  marks: Marks;
}

export interface RuleSummary {
  id: string;
  area: string;
  sentence: string;
  status: RuleStatus;
  place: Place;
  priority: Priority;
  markedForRefinement: boolean;
  // Only on a Rule with a waiting version.
  waitingFor?: string[];
  lastMove: Move | null;
  marks: Marks;
}

export interface NewRule {
  // The prefix of the product. Left out, the call is refused with the products to choose from.
  product?: string;
  area: string;
  sentence: string;
  examples?: string[];
  reason?: string;
  // A caller that retries passes the same key and gets the Rule the first call created.
  idempotencyKey?: string;
  // The id of a Rule of the same product with an approved version, which the new one follows from.
  derivedFrom?: string;
}

// Fields left out keep their value; an empty examples list clears the examples, and null clears the reason.
export interface RuleChange {
  sentence?: string;
  examples?: string[];
  reason?: string | null;
  // Required on an approved Rule.
  changeReason?: string;
}

export type VersionContent = Pick<RuleVersion, "sentence" | "examples" | "reason">;
// approvalWithdrawals: only how many there are counts, so a page loaded before one is refused though the text is the same.
export type ReviewedVersion = VersionContent & Pick<RuleVersion, "changeReason"> & { approvalWithdrawals: readonly unknown[]; approved?: number | null; lastQuestion?: number };

// What changed from one version to another; null where a field is unchanged. Examples are an
// ordered list (ADR 0002), so a reorder is a change too.
export interface Delta {
  sentence: { from: string; to: string } | null;
  examples: { from: string[]; to: string[] } | null;
  reason: { from: string | null; to: string | null } | null;
}

// An approved, withdrawn or replaced version, or one whose approval was withdrawn while a newer one waited, with the Delta from the approved version it replaced or would have
// replaced; comparedWith and delta are null for the first approved version.
export interface HistoryEntry {
  version: RuleVersion;
  comparedWith: number | null;
  delta: Delta | null;
}

export class InvalidRule extends Error {}
export class MalformedRuleId extends InvalidRule {}
export class RuleNotFound extends Error {
  constructor(id: string) {
    super(`${id} does not exist.`);
  }
}
export class PendingChanged extends Error {
  constructor(readonly ruleId: string) {
    super(`The pending version of ${ruleId} changed after it was reviewed`);
  }
}
export class QuestionAsked extends Error {
  constructor(readonly ruleId: string) {
    super(`A question was asked on ${ruleId} after it was reviewed`);
  }
}
export class MarkedForRefinement extends Error {
  constructor(readonly ruleId: string) {
    super(`${ruleId} is marked for refinement, so it cannot be approved. Remove the mark first.`);
  }
}
export class NothingToApprove extends Error {
  constructor(readonly ruleId: string) {
    super(`${ruleId} has no pending version to approve`);
  }
}

export function formatRuleId(prefix: string, number: number): string {
  return `${prefix}-${String(number).padStart(3, "0")}`;
}

// Rule numbers are PostgreSQL integers; a larger number cannot name a Rule.
const MAX_RULE_NUMBER = 2_147_483_647;

function parseRuleId(id: string): { prefix: string; number: number } {
  const match = /^([A-Z]{2,10})-(\d+)$/i.exec(id.trim());
  if (!match) throw new MalformedRuleId(`${id} is not a Rule id. Rule ids look like SHOP-001, with the prefix of the product; list_rules shows existing ids.`);
  const number = Number(match[2]);
  if (number > MAX_RULE_NUMBER) throw new RuleNotFound(id);
  return { prefix: match[1]!.toUpperCase(), number };
}

// The prefix in an id, or undefined when the text is not one.
export function prefixOf(id: string): string | undefined {
  return /^([A-Z]{2,10})-\d/i.exec(id.trim())?.[1];
}

// The id as Rulark writes it, for one typed as shop-1.
export function normalizeRuleId(id: string): string {
  const { prefix, number } = parseRuleId(id);
  return formatRuleId(prefix, number);
}

function idIs(id: string): SQL {
  const { prefix, number } = parseRuleId(id);
  return and(eq(products.prefix, prefix), eq(rules.number, number))!;
}

function idsAre(ids: string[]): SQL {
  const byPrefix = Map.groupBy(ids.map(parseRuleId), (id) => id.prefix);
  return or(sql`false`, ...[...byPrefix].map(([prefix, named]) => and(eq(products.prefix, prefix), among(rules.number, named.map((id) => id.number)))))!;
}

export function required(value: string, field: string, hint = ""): string {
  const trimmed = value.trim();
  if (!trimmed) throw new InvalidRule(`${field} must not be blank${hint}`);
  return trimmed;
}

function requiredExamples(examples: string[]): string[] {
  return examples.map((e, i) => required(e, `example ${i + 1}`));
}

export async function createRule(db: SpaceDb, input: NewRule, { by, via }: Actor): Promise<Rule> {
  const area = required(input.area, "area");
  const content = {
    sentence: required(input.sentence, "sentence"),
    examples: requiredExamples(input.examples ?? []),
    reason: input.reason === undefined ? null : required(input.reason, "reason"),
  };
  const givenKey = input.idempotencyKey === undefined ? null : required(input.idempotencyKey, "idempotency key");
  const keys = givenKey === null ? [] : await db.texts.keyForms(givenKey);

  const id = await transaction(db, async (tx) => {
    // Creations with the same key run one at a time, and so do creations and changes of sentence in the same product, so
    // the checks below see each other. The key's lock comes first in every caller.
    if (givenKey) await takeKeyTurn(tx, givenKey);
    const product = await findProduct(tx, input.product, { lock: true });
    // After the product's lock, as every write that needs both.
    const source = input.derivedFrom === undefined ? null : await load(tx, input.derivedFrom, { lock: true });

    if (givenKey) {
      const [used] = await tx.select({ id: rules.id }).from(rules).where(inArray(rules.idempotencyKey, keys));
      if (used) {
        const [existing] = await loadAll(tx, eq(rules.id, used.id));
        if (!existing) throw new InvalidRule(`The idempotency key ${givenKey} is already used. Use a new key for a new Rule.`);
        const { rule, versions } = existing;
        if (rule.product.prefix === product.prefix && rule.area === area && rule.derivedFrom === (source?.rule.id ?? null) && sameContent(versions[0]!, content)) return rule.id;
        throw new InvalidRule(
          `The idempotency key ${givenKey} already created ${rule.id}, in another product or Area or with different content. Use a new key for a new Rule.`,
        );
      }
    }
    // After the key: a retry returns the Rule already created, whatever happened to its source since.
    if (source) requireSource(source.rule, product.prefix);
    await refuseDuplicate(tx, product.prefix, area, content.sentence);
    await refuseCitations(tx, product.prefix, content.sentence);

    const [last] = await tx.select({ number: max(rules.number) }).from(rules).where(eq(rules.productId, product.id));
    const number = (last?.number ?? 0) + 1;
    const [created] = await tx.insert(rules).values({ productId: product.id, number, area, idempotencyKey: keys[0], derivedFrom: source?.row }).returning({ id: rules.id });
    await tx.insert(ruleVersions).values({ ruleId: created!.id, number: 1, createdBy: by, createdVia: via, ...(await sealVersion(tx.texts, { row: created!.id, number: 1 }, content)) });
    return formatRuleId(product.prefix, number);
  });
  return getRule(db, id);
}

// Refuses a Rule that a new one of this product cannot derive from.
function requireSource({ id, product, approved }: Rule, prefix: string): void {
  if (product.prefix !== prefix) throw new InvalidRule(`${id} is in another product. A Rule derives only from a Rule of its own product.`);
  if (!approved) throw new InvalidRule(`${id} has no approved version in effect, so no Rule can derive from it.`);
}

// A Rule may no longer follow from one that was archived.
async function markDependents(tx: SpaceTx, sources: number[], { by, via }: Actor): Promise<void> {
  await tx.update(rules).set({ refinementBy: by, refinementVia: via }).where(and(among(rules.derivedFrom, sources), isNull(rules.refinementBy)));
}

export type { Tx };

// Two Rules in one Area of a product must not say the same thing. Compares with each other Rule's current versions, not
// with superseded ones. Callers hold the product's lock.
async function refuseDuplicate(tx: SpaceTx, prefix: string, area: string, sentence: string, except?: number): Promise<void> {
  // The database compares the readable sentences. The encrypted ones are compared here.
  const candidates = await tx
    .select({ row: rules.id, rule: rules.number, number: ruleVersions.number, sentence: ruleVersions.sentence })
    .from(rules)
    .innerJoin(products, eq(products.id, rules.productId))
    .innerJoin(ruleVersions, eq(ruleVersions.ruleId, rules.id))
    .where(
      and(
        eq(products.prefix, prefix),
        eq(rules.area, area),
        or(eq(ruleVersions.sentence, sentence), like(ruleVersions.sentence, `${SEALED}%`)),
        except === undefined ? undefined : ne(rules.id, except),
        // The pending version, the one whose withdrawn approval waits again, and every one whose approval holds: which of
        // those is in effect depends on the Rules it cites.
        sql`((${ruleVersions.approvedAt} is null and ${ruleVersions.withdrawnAt} is null and ${ruleVersions.replacedAt} is null)
          or exists (select 1 from ${approvalWithdrawals} a where a.version_id = ${ruleVersions.id} and a.outcome is null)
          or (${ruleVersions.approvedAt} is not null and not exists (select 1 from ${approvalWithdrawals} a where a.version_id = ${ruleVersions.id} and a.outcome is distinct from 'approved')))`,
      ),
    );
  const sentences = await Promise.all(candidates.map((c) => tx.texts.open(c.sentence, versionPlace(c, "sentence"))));
  for (const [i, candidate] of candidates.entries()) {
    if (sentences[i] !== sentence) continue;
    const { rule } = await load(tx, formatRuleId(prefix, candidate.rule));
    if (!currentVersions(rule).some((v) => v.sentence === sentence)) continue;
    const next = {
      active: "Change that Rule with change_rule",
      icebox: "It is in the icebox: take it out",
      archived: "It is archived: unarchive it",
    }[rule.place];
    throw new InvalidRule(`${rule.id} in Area ${area} already has this sentence. ${next}, or write a different sentence.`);
  }
}

// The ids that the current versions of the Rule cite.
export function citationsOf(rule: Rule): string[] {
  return [...new Set(currentVersions(rule).flatMap((v) => citedIds(v.sentence)))];
}

// The active Rules with a current version that cites this one. The relation is read from the sentences; nothing stores it.
export function citersOf(records: RuleRecord[], id: string): RuleRecord[] {
  return records.filter(({ rule }) => rule.place === "active" && citationsOf(rule).includes(id));
}

const productRules = (tx: SpaceTx, prefix: string) => loadAll(tx, eq(products.prefix, prefix));

// The Rules with these ids, without the ones that do not exist. A statement binds at most 100 values on D1.
export async function loadCited(q: SpaceDb, ids: string[]): Promise<RuleRecord[]> {
  const found: RuleRecord[] = [];
  for (const some of inChunks(ids)) found.push(...(await loadAll(q, or(...some.map(idIs)))));
  return found;
}

// A citation names another Rule of the same product. Callers hold the product's lock.
async function refuseCitations(tx: SpaceTx, prefix: string, sentence: string, self?: string): Promise<void> {
  const ids = citedIds(sentence);
  if (ids.length === 0) return;
  const records = new Set((await productRules(tx, prefix)).map((r) => r.rule.id));
  for (const id of ids) {
    if (id === self) throw new InvalidRule(`${self} cannot cite itself.`);
    if (!records.has(id)) throw new InvalidRule(`The sentence cites ${id}, which is not a Rule of ${prefix}. A Rule cites Rules of its own product, with the id as list_rules writes it.`);
  }
}

// What a Rule says changed, so whoever cites it or derives from it has to look again (RULARK-285 and 265): marks the
// citers and dependents of each Rule whose version in effect in before was replaced or withdrawn since. A mark already
// there stays.
async function markFollowers(tx: SpaceTx, prefix: string, before: RuleRecord[], by: string, via: Origin): Promise<void> {
  // Nothing to mark, and no second read of the product, when no Rule there follows another.
  if (!before.some(({ rule, versions }) => rule.derivedFrom !== null || versions.some((v) => citedIds(v.sentence).length > 0))) return;
  const after = await productRules(tx, prefix);
  const effective = new Map(after.map((r) => [r.row, r.rule.approved?.number]));
  const changed = before.filter(({ row, rule }) => rule.approved && effective.get(row) !== rule.approved.number);
  const rows = [...new Set(changed.flatMap(({ rule }) => [...citersOf(after, rule.id), ...after.filter((r) => r.rule.place === "active" && r.rule.derivedFrom === rule.id)].flatMap((r) => (r.rule.refinement ? [] : r.row))))];
  for (const some of inChunks(rows)) await tx.update(rules).set({ refinementBy: by, refinementVia: via }).where(inArray(rules.id, some));
}

// What decides which versions are in effect.
interface Citing {
  id: string;
  archived: boolean;
  // Its approved versions, oldest first.
  approved: RuleVersion[];
}

// A version is in effect once every Rule it cites has a version in effect and is not archived (RULARK-283). Rules that
// cite each other take effect together: all start as live, and the ones that cannot hold drop out until none does.
function settle(candidates: Citing[]): { live: Set<string>; inEffect: Map<string, RuleVersion> } {
  const live = new Set(candidates.filter((r) => !r.archived).map((r) => r.id));
  const holds = (v: RuleVersion) => citedIds(v.sentence).every((id) => live.has(id));
  let size: number;
  do {
    size = live.size;
    for (const r of candidates) if (!r.approved.some(holds)) live.delete(r.id);
  } while (live.size < size);
  return { live, inEffect: new Map(candidates.flatMap((r) => { const v = r.approved.findLast(holds); return v ? [[r.id, v] as const] : []; })) };
}

const citing = ({ rule, versions }: RuleRecord): Citing => ({ id: rule.id, archived: rule.place === "archived", approved: versions.filter((v) => v.approvedAt !== null) });

// What approving the pending version of a Rule would do: the Rules it would wait for, and the Rules, itself included,
// whose version in effect would change.
export function previewApproval(records: RuleRecord[], id: string): { waitsFor: string[]; takeEffect: Set<string> } {
  const pending = records.find((r) => r.rule.id === id)!.rule.pending!;
  const { live, inEffect } = settle(records.map((r) => (r.rule.id === id ? { ...citing(r), approved: [...citing(r).approved, pending] } : citing(r))));
  return {
    waitsFor: citedIds(pending.sentence).filter((cited) => !live.has(cited)),
    takeEffect: new Set(records.flatMap(({ rule }) => (inEffect.get(rule.id)?.number !== rule.approved?.number ? rule.id : []))),
  };
}

// The number of the version of each Rule that was in effect at a time.
export function inEffectAt(records: RuleRecord[], at: Date): Map<string, number> {
  const approvedThen = (v: RuleVersion) => v.approvalWithdrawals.some((w) => w.approvedAt <= at && at < w.withdrawnAt) || (v.approvedAt !== null && v.approvedAt <= at);
  const { inEffect } = settle(records.map(({ rule, versions }) => ({ id: rule.id, archived: rule.moves.findLast((m) => m.movedAt <= at)?.to === "archived", approved: versions.filter(approvedThen) })));
  return new Map([...inEffect].map(([id, v]) => [id, v.number]));
}

// The latest approved version, in effect or waiting.
export function latestApproved(rule: Rule): RuleVersion | null {
  return rule.waiting ?? rule.approved;
}

// The text a person has to judge or read first: the pending one, or else the latest approved one.
export function newestVersion(rule: Rule): RuleVersion {
  return (rule.pending ?? latestApproved(rule))!;
}

function isPending(version: RuleVersion): boolean {
  return version.approvedAt === null && version.withdrawnAt === null && version.replacedAt === null && version.approvalWithdrawals.at(-1)?.outcome !== "newer_waiting";
}

export function wasApproved(version: RuleVersion): boolean {
  return version.approvedAt !== null || version.approvalWithdrawals.length > 0;
}

// The columns of a version with text that people write.
type VersionTexts = Pick<RuleVersion, "sentence" | "reason" | "changeReason" | "withdrawnReason" | "examples">;
// examples is stored as a list of readable texts, or as one string with the encrypted list.
type Stored<T> = { [K in keyof T]: K extends "examples" ? T[K] | string : T[K] };

function versionPlace(version: { row: number; number: number }, column: string): string {
  return `rule_versions.${column} ${version.row} v${version.number}`;
}

const questionPlace = (versionId: number) => `version_questions.reason of version ${versionId}`;
const answerPlace = (question: number) => `version_questions.answer ${question}`;
const approvalReasonPlace = (versionId: number) => `approval_withdrawals.reason of version ${versionId}`;
const approvalOutcomePlace = (versionId: number) => `approval_withdrawals.outcome_reason of version ${versionId}`;
const movePlace = (row: number) => `rule_moves.reason ${row}`;
export const releasePlace = (row: number) => `delta_takes.release_reason ${row}`;

async function sealVersion<T extends Partial<VersionTexts>>(texts: Texts, version: { row: number; number: number }, values: T): Promise<Stored<T>> {
  const sealed: Partial<Stored<VersionTexts>> = {};
  for (const column of ["sentence", "reason", "changeReason", "withdrawnReason"] as const) {
    const text = values[column];
    if (typeof text === "string") sealed[column] = await texts.seal(text, versionPlace(version, column));
  }
  if (values.examples) {
    const json = JSON.stringify(values.examples);
    const stored = await texts.seal(json, versionPlace(version, "examples"));
    sealed.examples = stored === json ? values.examples : stored;
  }
  return { ...(values as Stored<T>), ...sealed };
}

type VersionRow = Omit<RuleVersion, "questions" | "approvalWithdrawals">;

async function openVersion(texts: Texts, row: number, version: Stored<VersionRow>): Promise<VersionRow> {
  const place = (column: string) => versionPlace({ row, number: version.number }, column);
  const open = async (column: "reason" | "changeReason" | "withdrawnReason") => (version[column] === null ? null : texts.open(version[column], place(column)));
  const { examples: stored } = version;
  const [sentence, reason, changeReason, withdrawnReason, examples] = await Promise.all([
    texts.open(version.sentence, place("sentence")),
    open("reason"),
    open("changeReason"),
    open("withdrawnReason"),
    typeof stored === "string" ? texts.open(stored, place("examples")).then((json) => JSON.parse(json) as string[]) : stored,
  ]);
  return { ...version, sentence, reason, changeReason, withdrawnReason, examples };
}

const versionColumns = {
  number: ruleVersions.number,
  sentence: ruleVersions.sentence,
  examples: ruleVersions.examples,
  reason: ruleVersions.reason,
  createdAt: ruleVersions.createdAt,
  createdBy: ruleVersions.createdBy,
  createdVia: ruleVersions.createdVia,
  approvedAt: ruleVersions.approvedAt,
  approvedBy: ruleVersions.approvedBy,
  changeReason: ruleVersions.changeReason,
  withdrawnAt: ruleVersions.withdrawnAt,
  withdrawnBy: ruleVersions.withdrawnBy,
  withdrawnVia: ruleVersions.withdrawnVia,
  withdrawnReason: ruleVersions.withdrawnReason,
  replacedAt: ruleVersions.replacedAt,
};

const questionColumns = {
  id: versionQuestions.id,
  reason: versionQuestions.reason,
  askedBy: versionQuestions.askedBy,
  askedVia: versionQuestions.askedVia,
  askedAt: versionQuestions.askedAt,
  answer: versionQuestions.answer,
  answeredBy: versionQuestions.answeredBy,
  answeredVia: versionQuestions.answeredVia,
  answeredAt: versionQuestions.answeredAt,
};

// What the version is now: its own row, with what happened after each withdrawal of its approval.
function applyWithdrawals(version: VersionRow, records: (typeof approvalWithdrawals.$inferSelect)[]): Omit<RuleVersion, "questions"> {
  const history: ApprovalWithdrawal[] = [];
  let approval = { approvedAt: version.approvedAt, approvedBy: version.approvedBy };
  let ended: Partial<VersionRow> = {};
  for (const { withdrawnAt, withdrawnBy, reason, outcome, outcomeAt, outcomeBy, outcomeVia, outcomeReason } of records) {
    history.push({ approvedAt: approval.approvedAt!, approvedBy: approval.approvedBy!, withdrawnAt, withdrawnBy, reason, outcome });
    approval = outcome === "approved" ? { approvedAt: outcomeAt, approvedBy: outcomeBy } : { approvedAt: null, approvedBy: null };
    if (outcome === "withdrawn") ended = { withdrawnAt: outcomeAt, withdrawnBy: outcomeBy, withdrawnVia: outcomeVia, withdrawnReason: outcomeReason };
    if (outcome === "replaced") ended = { replacedAt: outcomeAt };
  }
  return { ...version, ...approval, ...ended, approvalWithdrawals: history };
}

const moveColumns = { to: ruleMoves.to, reason: ruleMoves.reason, movedBy: ruleMoves.movedBy, movedVia: ruleMoves.movedVia, movedAt: ruleMoves.movedAt };

const takeColumns = {
  fromVersion: deltaTakes.fromVersion,
  toVersion: deltaTakes.toVersion,
  takenBy: deltaTakes.takenBy,
  takenVia: deltaTakes.takenVia,
  takenAt: deltaTakes.takenAt,
  releasedBy: deltaTakes.releasedBy,
  releasedVia: deltaTakes.releasedVia,
  releasedAt: deltaTakes.releasedAt,
  releaseReason: deltaTakes.releaseReason,
  pullRequest: deltaTakes.pullRequest,
  pullRequestBy: deltaTakes.pullRequestBy,
  pullRequestVia: deltaTakes.pullRequestVia,
};

export interface RuleRecord {
  // The id of the Rule's row, which the other tables refer to.
  row: number;
  rule: Rule;
  // Why the product's setting keeps the approval of the version in effect from being withdrawn, or null when it does not.
  approvalLock: string | null;
  // The take that withdrawing that approval ends: of a version that is taken and not Merged.
  endsTake: Take | undefined;
  // Oldest first.
  versions: RuleVersion[];
}

// Reads a Rule and all its versions. With lock, the Rule's row stays locked until the transaction ends, so
// writes to one Rule run one at a time. With product, its product is locked first, for the writes that need both.
export async function load(q: SpaceDb, id: string, { lock = false, product = false } = {}): Promise<RuleRecord> {
  const named = idIs(id);
  if (product) await lockProductsOf(q, named);
  if (lock) await lockRules(q, named);
  const [record] = await loadAll(q, named);
  if (!record) throw new RuleNotFound(id);
  return record;
}

// Who needs a product's lock and a Rule's takes the product's first: whoever holds it updates the citers of a Rule,
// and would wait forever for one that waits for the product. In one order, for calls that name several products.
async function lockProductsOf(q: SpaceDb, where: SQL): Promise<void> {
  const ofRules = q.select({ id: rules.productId }).from(rules).innerJoin(products, eq(products.id, rules.productId)).where(and(where, q.visible));
  await lockRows(q.select({ id: products.id }).from(products).where(inArray(products.id, ofRules)).orderBy(asc(products.id)), "update");
}

// In the order the Rules were created, so two calls that share Rules wait for each other instead of deadlocking.
async function lockRules(q: SpaceDb, where: SQL): Promise<void> {
  await lockRows(q.select({ id: rules.id }).from(rules).innerJoin(products, eq(products.id, rules.productId)).where(and(where, q.visible)).orderBy(asc(rules.id)), "update", { of: rules });
}

// In the order they were created. where can use the columns of rules and products.
export async function loadAll(q: SpaceDb, where?: SQL): Promise<RuleRecord[]> {
  let evidence: Promise<Map<number, Evidence>> | undefined;
  const once = () => (evidence ??= loadEvidence(q));
  const read = await readRules(q, once, where);
  // Which versions are in effect also depends on the cited Rules, which where may leave out.
  const all = [...read];
  const asked = new Set(all.map(({ record }) => record.rule.id));
  for (let added = read; added.length > 0; ) {
    const unread = [...new Set(added.flatMap(({ record }) => citing(record).approved.flatMap((v) => citedIds(v.sentence))))].filter((id) => !asked.has(id));
    added = [];
    for (const some of inChunks(unread)) added.push(...(await readRules(q, once, or(...some.map(idIs)))));
    for (const id of unread) asked.add(id);
    all.push(...added);
  }
  const { live, inEffect } = settle(all.map(({ record }) => citing(record)));
  return read.map((found) => finish(found, live, inEffect.get(found.record.rule.id) ?? null));
}

// A Rule as stored, without what depends on which versions are in effect.
interface Read {
  record: RuleRecord;
  proof: Evidence | undefined;
  withdrawUntil: WithdrawalLimit;
}

function finish({ record, proof, withdrawUntil }: Read, live: Set<string>, approved: RuleVersion | null): RuleRecord {
  const { row, rule, versions } = record;
  const latest = citing(record).approved.at(-1) ?? null;
  const waiting = latest !== approved ? latest : null;
  const built = { row, versions, takes: rule.takes };
  const merged = latest !== null && isMerged(built, proof, latest);
  const held = rule.takes.find((t) => t.releasedAt === null && t.toVersion === latest?.number);
  const lock = merged ? "is Merged" : withdrawUntil === "taken" && held ? `was taken to build by ${held.takenBy}` : null;
  return {
    row,
    rule: { ...rule, approved, waiting, waitingFor: waiting ? citedIds(waiting.sentence).filter((id) => !live.has(id)) : [], marks: marksOf(built, proof, approved?.number ?? 0) },
    approvalLock: withdrawUntil === "always" ? null : lock,
    endsTake: merged ? undefined : held,
    versions,
  };
}

async function readRules(q: SpaceDb, loadProof: () => Promise<Map<number, Evidence>>, where?: SQL): Promise<Read[]> {
  const rows = await q
    .select({ id: rules.id, productId: rules.productId, number: rules.number, area: rules.area, derivedFrom: rules.derivedFrom, priority: rules.priority, refinementBy: rules.refinementBy, refinementVia: rules.refinementVia, priorityBy: rules.priorityBy, priorityVia: rules.priorityVia, withdrawUntil: products.withdrawUntil, product: { name: products.name, prefix: products.prefix } })
    .from(rules)
    .innerJoin(products, eq(products.id, rules.productId))
    .where(and(where, q.visible))
    .orderBy(asc(rules.id));
  if (rows.length === 0) return [];
  // As subqueries: a list of ids would bind more values than D1 and a space's SQLite take in one statement.
  const ids = q.select({ id: rules.id }).from(rules).innerJoin(products, eq(products.id, rules.productId)).where(and(where, q.visible));
  const versionIds = q.select({ id: ruleVersions.id }).from(ruleVersions).where(inArray(ruleVersions.ruleId, ids));
  const { texts } = q;
  // A source is in the same product, so its number is all its id needs.
  const sourceIds = rows.flatMap((r) => r.derivedFrom ?? []);
  const sources = sourceIds.length === 0 ? [] : await q.select({ id: rules.id, number: rules.number }).from(rules).where(among(rules.id, sourceIds));
  const sourceNumbers = new Map(sources.map((r) => [r.id, r.number]));
  const storedVersions = await q
    .select({ ruleId: ruleVersions.ruleId, rowId: ruleVersions.id, version: versionColumns })
    .from(ruleVersions)
    .where(inArray(ruleVersions.ruleId, ids))
    .orderBy(asc(ruleVersions.number));
  const versions = await Promise.all(storedVersions.map(async (v) => ({ ...v, version: await openVersion(texts, v.ruleId, v.version) })));
  const storedQuestions = await q
    .select({ versionId: versionQuestions.versionId, question: questionColumns })
    .from(versionQuestions)
    .where(inArray(versionQuestions.versionId, versionIds))
    .orderBy(asc(versionQuestions.id));
  const questions = await Promise.all(
    storedQuestions.map(async ({ versionId, question: { reason, answer, ...rest } }) => ({
      versionId,
      question: { ...rest, reason: await texts.open(reason, questionPlace(versionId)), answer: answer === null ? null : await texts.open(answer, answerPlace(rest.id)) },
    })),
  );
  const storedWithdrawals = await q
    .select()
    .from(approvalWithdrawals)
    .where(inArray(approvalWithdrawals.versionId, versionIds))
    .orderBy(asc(approvalWithdrawals.id));
  const withdrawals = await Promise.all(
    storedWithdrawals.map(async (w) => ({
      ...w,
      reason: await texts.open(w.reason, approvalReasonPlace(w.versionId)),
      outcomeReason: w.outcomeReason === null ? null : await texts.open(w.outcomeReason, approvalOutcomePlace(w.versionId)),
    })),
  );
  const storedMoves = await q.select({ ruleId: ruleMoves.ruleId, move: moveColumns }).from(ruleMoves).where(inArray(ruleMoves.ruleId, ids)).orderBy(asc(ruleMoves.id));
  const moves = await Promise.all(storedMoves.map(async ({ ruleId, move }) => ({ ruleId, move: { ...move, reason: await texts.open(move.reason, movePlace(ruleId)) } })));
  const storedTakes = await q.select({ ruleId: deltaTakes.ruleId, take: takeColumns }).from(deltaTakes).where(inArray(deltaTakes.ruleId, ids)).orderBy(asc(deltaTakes.id));
  const takes = await Promise.all(
    storedTakes.map(async ({ ruleId, take }) => ({ ruleId, take: { ...take, releaseReason: take.releaseReason === null ? null : await texts.open(take.releaseReason, releasePlace(ruleId)) } })),
  );
  const evidence = await loadProof();

  const versionsByRule = Map.groupBy(versions, (v) => v.ruleId);
  const questionsByVersion = Map.groupBy(questions, (r) => r.versionId);
  const withdrawalsByVersion = Map.groupBy(withdrawals, (w) => w.versionId);
  const movesByRule = Map.groupBy(moves, (m) => m.ruleId);
  const takesByRule = Map.groupBy(takes, (t) => t.ruleId);
  return rows.map((row) => {
    const own = (versionsByRule.get(row.id) ?? []).map(({ rowId, version }) => ({
      ...applyWithdrawals(version, withdrawalsByVersion.get(rowId) ?? []),
      questions: (questionsByVersion.get(rowId) ?? []).map((r) => r.question),
    }));
    const ownMoves = (movesByRule.get(row.id) ?? []).map((r) => r.move);
    const ownTakes = (takesByRule.get(row.id) ?? []).map((r) => r.take);
    const pending = own.find(isPending) ?? null;
    const place = ownMoves.at(-1)?.to ?? "active";
    const rule: Rule = {
      id: formatRuleId(row.product.prefix, row.number),
      product: row.product,
      area: row.area,
      derivedFrom: row.derivedFrom === null ? null : formatRuleId(row.product.prefix, sourceNumbers.get(row.derivedFrom)!),
      status: pending ? "pending" : "approved",
      place,
      priority: row.priority,
      // Only an active Rule asks for refinement. A Rule set aside may still store a mark from before moving removed it.
      refinement: row.refinementBy === null || place !== "active" ? null : { by: row.refinementBy, via: row.refinementVia },
      priorityBy: row.priorityBy,
      priorityVia: row.priorityVia,
      approved: null,
      waiting: null,
      waitingFor: [],
      pending,
      wasApproved: own.some(wasApproved),
      moves: ownMoves,
      takes: ownTakes,
      marks: { merged: null, deployed: null, tested: null },
    };
    return { record: { row: row.id, rule, approvalLock: null, endsTake: undefined, versions: own }, proof: evidence.get(row.productId), withdrawUntil: row.withdrawUntil };
  });
}

// The version waiting for a decision, the approved one not in effect yet and the one in effect, each if any.
export function currentVersions(rule: Rule): RuleVersion[] {
  return [rule.pending, rule.waiting, rule.approved].filter((v) => v !== null);
}

// The questions nobody answered on the current versions; the ones on earlier versions are part of the history.
export function openQuestions(rule: Rule): { version: number; question: Question }[] {
  return currentVersions(rule).flatMap(({ number, questions }) => questions.filter((q) => !q.answeredAt).map((question) => ({ version: number, question })));
}

// The search of the web app and of list_rules: the id, the Area, and the text of the current versions, whatever the case.
export function mentions(rule: Rule, text: string): boolean {
  const wanted = text.trim().toLowerCase();
  const searched = [rule.id, rule.area, ...currentVersions(rule).flatMap((v) => [v.sentence, asWords(v.sentence), v.reason ?? "", ...v.examples])];
  return searched.some((s) => s.toLowerCase().includes(wanted));
}

// A Rule set aside can only be read or moved.
export function requireActive(rule: Rule): void {
  if (rule.place === "icebox") throw new InvalidRule(`${rule.id} is in the icebox. Take it out of the icebox first.`);
  if (rule.place === "archived") throw new InvalidRule(`${rule.id} is archived. Unarchive it first.`);
}

export async function getRule(db: SpaceDb, id: string): Promise<Rule> {
  return (await load(db, id)).rule;
}

// Every version that is no longer pending, newest first.
export function historyOf({ versions }: RuleRecord): HistoryEntry[] {
  const history: HistoryEntry[] = [];
  let lastApproved: RuleVersion | null = null;
  for (const version of versions) {
    if (isPending(version)) continue;
    history.push({ version, comparedWith: lastApproved?.number ?? null, delta: lastApproved && delta(lastApproved, version) });
    if (version.approvedAt !== null) lastApproved = version;
  }
  return history.reverse();
}

export function sameList(a: string[], b: string[]): boolean {
  return a.length === b.length && a.every((e, i) => e === b[i]);
}

function sameContent(a: VersionContent, b: VersionContent): boolean {
  return a.sentence === b.sentence && a.reason === b.reason && sameList(a.examples, b.examples);
}

type Written = VersionContent & Pick<RuleVersion, "changeReason">;

function sameWritten(a: Written, b: Written): boolean {
  return sameContent(a, b) && a.changeReason === b.changeReason;
}

function sameReviewed(pending: RuleVersion, reviewed: ReviewedVersion): boolean {
  return sameWritten(pending, reviewed) && pending.approvalWithdrawals.length === reviewed.approvalWithdrawals.length;
}

// See RuleChange for how fields are kept or cleared. On an approved Rule this creates a pending version and
// readers keep the approved one. An existing pending version is overwritten, unless someone questioned it: then
// it stays in the history and the change becomes the next version, and so does one whose approval was withdrawn.
export async function changeRule(db: SpaceDb, id: string, change: RuleChange, { by, via }: Actor): Promise<Rule> {
  return transaction(db, async (tx) => {
    const { row, rule, versions } = await load(tx, id, { lock: true, product: change.sentence !== undefined });
    requireActive(rule);
    const current = newestVersion(rule);
    const approved = latestApproved(rule);
    const next = {
      sentence: change.sentence === undefined ? current.sentence : required(change.sentence, "sentence"),
      examples: change.examples === undefined ? current.examples : requiredExamples(change.examples),
      reason: change.reason === undefined ? current.reason : change.reason === null ? null : required(change.reason, "reason", "; pass null to remove it"),
      changeReason:
        // A version whose approval was withdrawn keeps the reason it had.
        change.changeReason === undefined && !approved
          ? current.changeReason
          : required(change.changeReason ?? "", "the reason for the change", `: ${rule.id} is approved, so say why it changes`),
    };
    if (approved && sameContent(approved, next)) {
      throw new InvalidRule(
        rule.pending
          ? `This change matches the approved version of ${rule.id}. The pending v${rule.pending.number} stays until a person approves it in the Rulark web app; change it again to replace it.`
          : `This change matches the approved version of ${rule.id}, so there is nothing to change.`,
      );
    }

    // A pending version stays in the history when someone questioned it, or once approved it, so its number keeps its text.
    const questioned = rule.pending !== null && rule.pending.questions.length > 0;
    const kept = rule.pending !== null && (questioned || wasApproved(rule.pending));
    if (kept && sameContent(rule.pending!, next)) {
      const instead = questioned ? "To keep its wording, answer its question instead." : "It already waits for approval.";
      throw new InvalidRule(`This change matches the pending v${rule.pending!.number} of ${rule.id}. ${instead}`);
    }

    if (next.sentence !== current.sentence) {
      await refuseDuplicate(tx, rule.product.prefix, rule.area, next.sentence, row);
      await refuseCitations(tx, rule.product.prefix, next.sentence, rule.id);
    }
    if (rule.pending && !kept) {
      // A call that leaves the version as it is, as a retry does, does not change who wrote it.
      await updateVersion(tx, row, rule.pending, sameWritten(rule.pending, next) ? next : { ...next, createdBy: by, createdVia: via });
    } else {
      // Before the insert: a Rule has at most one pending version.
      if (rule.pending && wasApproved(rule.pending)) await settleWithdrawal(tx, row, rule.pending, { outcome: "replaced" });
      else if (rule.pending) await updateVersion(tx, row, rule.pending, { replacedAt: now() });
      const latest = Math.max(...versions.map((v) => v.number));
      await tx.insert(ruleVersions).values({ ruleId: row, number: latest + 1, createdBy: by, createdVia: via, ...(await sealVersion(tx.texts, { row, number: latest + 1 }, next)) });
    }
    // A new text is what a refinement produces. A retry, or a new reason for the change alone, leaves the text as it was.
    if (!sameContent(current, next)) await unmarkRefinement(tx, row);
    return (await load(tx, rule.id)).rule;
  });
}

async function updateVersion(tx: SpaceTx, row: number, version: RuleVersion, set: Omit<PgUpdateSetSource<typeof ruleVersions>, keyof VersionTexts> & Partial<VersionTexts>): Promise<void> {
  await tx
    .update(ruleVersions)
    .set(await sealVersion(tx.texts, { row, number: version.number }, set))
    .where(and(eq(ruleVersions.ruleId, row), eq(ruleVersions.number, version.number)));
}

async function versionRowId(tx: SpaceTx, row: number, number: number): Promise<number> {
  const [version] = await tx.select({ id: ruleVersions.id }).from(ruleVersions).where(and(eq(ruleVersions.ruleId, row), eq(ruleVersions.number, number)));
  return version!.id;
}

// Ends the wait of a version whose approval was withdrawn.
async function settleWithdrawal(
  tx: SpaceTx,
  row: number,
  version: RuleVersion,
  { outcome, by, via, reason }: { outcome: "approved" | "withdrawn" | "replaced"; by?: string; via?: Origin; reason?: string },
): Promise<void> {
  const id = await versionRowId(tx, row, version.number);
  await tx
    .update(approvalWithdrawals)
    .set({ outcome, outcomeAt: now(), outcomeBy: by, outcomeVia: via, outcomeReason: reason === undefined ? undefined : await tx.texts.seal(reason, approvalOutcomePlace(id)) })
    .where(and(eq(approvalWithdrawals.versionId, id), isNull(approvalWithdrawals.outcome)));
}

export function delta(from: VersionContent, to: VersionContent): Delta {
  return {
    sentence: from.sentence === to.sentence ? null : { from: from.sentence, to: to.sentence },
    examples: sameList(from.examples, to.examples) ? null : { from: from.examples, to: to.examples },
    reason: from.reason === to.reason ? null : { from: from.reason, to: to.reason },
  };
}

// The approval in effect can be withdrawn while a change waits, so a page says which one it compared with.
function approvalMoved(rule: Rule, reviewed: ReviewedVersion): boolean {
  return reviewed.approved !== undefined && reviewed.approved !== (latestApproved(rule)?.number ?? null);
}

// Question ids only grow, so a page that shows a lower one than this was loaded before a question.
export function lastQuestion(rule: Rule): number {
  return Math.max(0, ...currentVersions(rule).flatMap((v) => v.questions.map((q) => q.id)));
}

// A short mark of what a page showed, to tell that it changed since. It guards against accidents only: the person who
// sends it could as well load the page again.
function fingerprint(value: unknown): string {
  let hash = 0x811c9dc5;
  for (const char of JSON.stringify(value)) hash = Math.imul(hash ^ char.codePointAt(0)!, 0x01000193) >>> 0;
  return hash.toString(36);
}

const written = (v: RuleVersion) => [v.number, v.sentence, v.examples, v.reason, v.changeReason];

// What the form to ask a question says the page showed of each version it can ask about.
export function questionSeen(rule: Rule): string {
  return currentVersions(rule).map((v) => `${v.number}:${fingerprint(written(v))}`).join(",");
}

// What a form to archive says the page showed of a Rule: its text and its approval.
export function archiveSeen({ id, approved, waiting, pending }: Rule): string {
  return `${id}:${fingerprint([approved && [written(approved), approved.approvedAt], pending && written(pending), ...(waiting ? [written(waiting), waiting.approvedAt] : [])])}`;
}

export class OutdatedPage extends InvalidRule {
  constructor(readonly ruleIds: string[]) {
    super(`${ruleIds.join(", ")} changed after you opened this page. Read ${ruleIds.length === 1 ? "it" : "them"} again, then decide.`);
  }
}

// Approval happens only in the web app; no MCP tool calls this. The approver passes the content
// they reviewed, so a pending version replaced after they opened it is not approved in their name.
export async function approveRule(db: SpaceDb, id: string, { by, reviewed }: { by: string; reviewed: ReviewedVersion | undefined }): Promise<Rule> {
  const approver = required(by, "approver");
  return transaction(db, async (tx) => {
    // The product's lock waits for whoever writes a citation or approves in it.
    const { row, rule } = await load(tx, id, { lock: true, product: true });
    requireActive(rule);
    if (!rule.pending) throw new NothingToApprove(rule.id);
    if (!reviewed || approvalMoved(rule, reviewed) || !sameReviewed(rule.pending, reviewed)) throw new PendingChanged(rule.id);
    if (reviewed.lastQuestion !== undefined && lastQuestion(rule) > reviewed.lastQuestion) throw new QuestionAsked(rule.id);
    if (rule.refinement) throw new MarkedForRefinement(rule.id);
    const before = await productRules(tx, rule.product.prefix);
    if (wasApproved(rule.pending)) await settleWithdrawal(tx, row, rule.pending, { outcome: "approved", by: approver });
    else await updateVersion(tx, row, rule.pending, { approvedAt: now(), approvedBy: approver });
    await markFollowers(tx, rule.product.prefix, before, approver, "web");
    return (await load(tx, rule.id)).rule;
  });
}

// Ends a pending change without approving it: the approved version stays in effect, and the withdrawn version
// stays in the history. Like the actions below, repeating it with the same text, as a double click or a retry
// does, changes nothing. A Rule never approved has no version to fall back to, so it is refused.
// reviewed: what the person saw, when they act from a page that may be stale (see approveRule).
export async function withdrawPending(db: SpaceDb, id: string, input: Actor & { reason: string; reviewed?: ReviewedVersion }): Promise<Rule> {
  const reason = required(input.reason, "reason");
  return transaction(db, async (tx) => {
    const { row, rule, versions } = await load(tx, id, { lock: true });
    requireActive(rule);
    // The last change withdrawn is not always the latest version: an earlier one waits again when its approval is withdrawn.
    const last = versions.filter((v) => v.withdrawnAt).sort((a, b) => a.withdrawnAt!.getTime() - b.withdrawnAt!.getTime()).at(-1);
    if (!rule.pending && last?.withdrawnBy === input.by && last.withdrawnReason === reason) return rule;
    if (!latestApproved(rule)) {
      const why = rule.wasApproved
        ? "has no approved version now, so there is none to go back to. Change it or archive it instead."
        : "was never approved, so there is no approved version to go back to. Change it, archive it or put it in the icebox instead.";
      throw new InvalidRule(`${rule.id} ${why}`);
    }
    if (!rule.pending) throw new InvalidRule(`${rule.id} has no pending change to withdraw.`);
    if (input.reviewed && (approvalMoved(rule, input.reviewed) || !sameReviewed(rule.pending, input.reviewed))) throw new PendingChanged(rule.id);
    if (wasApproved(rule.pending)) await settleWithdrawal(tx, row, rule.pending, { outcome: "withdrawn", by: input.by, via: input.via, reason });
    else await updateVersion(tx, row, rule.pending, { withdrawnAt: now(), withdrawnBy: input.by, withdrawnVia: input.via, withdrawnReason: reason });
    return (await load(tx, rule.id)).rule;
  });
}

// What the form to withdraw an approval says will happen, so that a page that is stale by then is refused.
export function approvalSeen(rule: Rule): string {
  const { pending, takes, marks } = rule;
  const approved = latestApproved(rule);
  const waiting = pending && [pending.number, pending.sentence, pending.examples, pending.reason, pending.changeReason];
  const take = takes.find((t) => t.releasedAt === null && t.toVersion === approved?.number);
  return JSON.stringify([approved?.approvedAt, waiting, take?.takenAt, take?.pullRequest, marks.merged?.version]);
}

// Takes back the approval of the latest approved version, in effect or waiting: the one approved before it counts again. The version waits for
// approval again, unless a newer one already waits. version: the approved one the person saw.
// seen: approvalSeen of the page they acted from.
export async function withdrawApproval(db: SpaceDb, id: string, input: Actor & { version: number; reason: string; seen?: string }): Promise<Rule> {
  const reason = required(input.reason, "reason");
  return transaction(db, async (tx) => {
    const { row, rule, versions, approvalLock, endsTake } = await load(tx, id, { lock: true, product: true });
    requireActive(rule);
    const version = latestApproved(rule);
    if (version?.number !== input.version) {
      const last = versions.find((v) => v.number === input.version)?.approvalWithdrawals.at(-1);
      if (last?.withdrawnBy === input.by && last.reason === reason) return rule;
      throw new InvalidRule(`v${input.version} of ${rule.id} ${rule.waiting ? "is not the latest approved version" : "is not in effect"}, so it has no approval to withdraw.`);
    }
    if (input.seen !== undefined && input.seen !== approvalSeen(rule)) throw new PendingChanged(rule.id);
    if (approvalLock) {
      throw new InvalidRule(`v${version.number} of ${rule.id} ${approvalLock}, so its approval cannot be withdrawn. To change the behavior, change the Rule and approve the change.`);
    }
    const before = await productRules(tx, rule.product.prefix);
    const versionId = await versionRowId(tx, row, version.number);
    const waits = rule.pending === null;
    // The withdrawal and the take it releases carry the same instant (builtBy in ./marks).
    const at = now();
    await tx.insert(approvalWithdrawals).values({
      versionId,
      withdrawnAt: at,
      withdrawnBy: input.by,
      reason: await tx.texts.seal(reason, approvalReasonPlace(versionId)),
      ...(!waits && { outcome: "newer_waiting" as const, outcomeAt: at }),
    });
    // Nobody builds what is not approved, so a take of this version ends with the same reason. A Merged one is already built.
    if (endsTake) {
      await tx
        .update(deltaTakes)
        .set({ releasedAt: at, releasedBy: input.by, releasedVia: input.via, releaseReason: await tx.texts.seal(reason, releasePlace(row)) })
        .where(and(eq(deltaTakes.ruleId, row), eq(deltaTakes.toVersion, version.number), isNull(deltaTakes.releasedAt)));
    }
    await markFollowers(tx, rule.product.prefix, before, input.by, input.via);
    return (await load(tx, rule.id)).rule;
  });
}

// Records a doubt about the pending version or the approved one in effect, without changing its status.
// seen: questionSeen of the page they asked from.
export async function askQuestion(db: SpaceDb, id: string, input: Actor & { version: number; reason: string; seen?: string }): Promise<Rule> {
  const reason = required(input.reason, "reason");
  return transaction(db, async (tx) => {
    const { row, rule } = await load(tx, id, { lock: true });
    requireActive(rule);
    const version = currentVersions(rule).find((v) => v.number === input.version);
    const shown = input.seen?.split(",").find((entry) => entry.startsWith(`${input.version}:`));
    if (shown && !questionSeen(rule).split(",").includes(shown)) throw new OutdatedPage([rule.id]);
    if (!version) {
      const current = [rule.approved && `approved v${rule.approved.number}`, rule.waiting && `waiting v${rule.waiting.number}`, rule.pending && `pending v${rule.pending.number}`].filter(Boolean).join(" and ");
      throw new InvalidRule(`v${input.version} of ${rule.id} is neither pending nor in effect. ${rule.id} has ${current}.`);
    }
    if (version.questions.some((q) => q.answeredAt === null && q.reason === reason && q.askedBy === input.by)) return rule;
    const asked = await versionRowId(tx, row, version.number);
    await tx.insert(versionQuestions).values({ versionId: asked, reason: await tx.texts.seal(reason, questionPlace(asked)), askedBy: input.by, askedVia: input.via });
    return (await load(tx, rule.id)).rule;
  });
}

// Answers an open question on any version of the Rule, including one in the history.
export async function answerQuestion(db: SpaceDb, id: string, input: Actor & { question: number; answer: string }): Promise<Rule> {
  const answer = required(input.answer, "answer");
  return transaction(db, async (tx) => {
    const { rule, versions } = await load(tx, id, { lock: true });
    requireActive(rule);
    const question = versions.flatMap((v) => v.questions).find((q) => q.id === input.question);
    if (!question) throw new InvalidRule(`${rule.id} has no question ${input.question}.`);
    if (question.answeredBy === input.by && question.answer === answer) return rule;
    if (question.answeredAt) throw new InvalidRule(`${question.answeredBy} already answered this question on ${rule.id}: ${question.answer}`);
    await tx.update(versionQuestions).set({ answer: await tx.texts.seal(answer, answerPlace(question.id)), answeredBy: input.by, answeredVia: input.via, answeredAt: now() }).where(eq(versionQuestions.id, question.id));
    return (await load(tx, rule.id)).rule;
  });
}

async function unmarkRefinement(tx: SpaceTx, row: number): Promise<void> {
  await tx.update(rules).set({ refinementBy: null, refinementVia: null }).where(eq(rules.id, row));
}

// Changes no version or status. The mark stays until someone removes it, the text changes or the Rule is moved, and
// no version is approved while it is there.
export async function setRefinement(db: SpaceDb, id: string, marked: boolean, { by, via }: Actor): Promise<Rule> {
  return transaction(db, async (tx) => {
    const { row, rule } = await load(tx, id, { lock: true });
    requireActive(rule);
    // Marking a marked Rule changes nothing, so who marked it stays.
    if ((rule.refinement !== null) === marked) return rule;
    if (marked) await tx.update(rules).set({ refinementBy: by, refinementVia: via }).where(eq(rules.id, row));
    else await unmarkRefinement(tx, row);
    return { ...rule, refinement: marked ? { by, via } : null };
  });
}

// Changes no version, so it needs no approval. The Rule keeps the priority after it is built, until someone sets another.
export async function setPriority(db: SpaceDb, id: string, priority: Priority, { by, via }: Actor): Promise<Rule> {
  return transaction(db, async (tx) => {
    const { row, rule } = await load(tx, id, { lock: true });
    requireActive(rule);
    // Setting the priority it already has changes nothing, so who set it stays.
    if (rule.priority === priority) return rule;
    await tx.update(rules).set({ priority, priorityBy: by, priorityVia: via }).where(eq(rules.id, row));
    return { ...rule, priority, priorityBy: by, priorityVia: via };
  });
}

const moveKinds = {
  archive: { from: ["active", "icebox"], to: "archived" },
  unarchive: { from: ["archived"], to: "active" },
  put_in_icebox: { from: ["active"], to: "icebox" },
  take_out_of_icebox: { from: ["icebox"], to: "active" },
} as const satisfies Record<string, { from: readonly Place[]; to: Place }>;
export type MoveKind = keyof typeof moveKinds;

const placeText = { active: "among the active Rules", icebox: "in the icebox", archived: "archived" } as const;

// Why the Rule, as it is now, cannot make this move; null when it can.
export function moveRefusal(rule: Rule, kind: MoveKind): string | null {
  const from: readonly Place[] = moveKinds[kind].from;
  if (!from.includes(rule.place)) return `${rule.id} is ${placeText[rule.place]}, not ${from.map((p) => placeText[p]).join(" or ")}.`;
  if (kind === "put_in_icebox" && rule.wasApproved) {
    return `${rule.id} ${latestApproved(rule) ? "has an approved version" : "was approved before"}, and only never-approved Rules can be put in the icebox.${latestApproved(rule) && rule.pending ? ` Withdraw its pending v${rule.pending.number} instead.` : ""}`;
  }
  if (kind === "archive") {
    // Merged comes first: a built Delta stays taken, and releasing it is not the way out.
    if (rule.marks.merged) return `${rule.id} is already built: v${rule.marks.merged.version} is Merged. Only a Rule that nobody built can be archived.`;
    const held = rule.takes.findLast((t) => t.releasedAt === null);
    if (held) return `${held.takenBy} took the Delta of ${rule.id} up to v${held.toVersion}. Unless it is already built, an agent can release it with release_delta, and the Rule can then be archived.`;
  }
  return null;
}

// refuse: why this person cannot move the Rule, or null when they can.
interface MoveInput extends Actor {
  reason: string;
  refuse?: (rule: Rule, kind: MoveKind) => string | null;
  // archiveSeen of each Rule on the page the person archived from.
  seen?: string[];
}

export async function moveRule(db: SpaceDb, id: string, kind: MoveKind, input: MoveInput): Promise<Rule> {
  const reason = required(input.reason, "reason");
  return transaction(db, async (tx) => {
    const record = await load(tx, id, { lock: true, product: true });
    await moveAll(tx, [record], kind, { ...input, reason });
    return (await load(tx, record.rule.id)).rule;
  });
}

// Archives every Rule named, or none of them. Answers their ids, in the order they were created and without repeats.
export async function archiveRules(db: SpaceDb, ids: string[], input: MoveInput): Promise<string[]> {
  if (ids.length === 0) throw new InvalidRule("Name at least one Rule to archive.");
  const reason = input.reason.trim();
  // Refused together with the Rules that cannot be archived, so one answer names everything to fix.
  const refusals = reason ? [] : ["reason must not be blank."];
  const parsed = ids.flatMap((id) => {
    try {
      return normalizeRuleId(id);
    } catch (error) {
      if (!(error instanceof InvalidRule || error instanceof RuleNotFound)) throw error;
      refusals.push(error.message);
      return [];
    }
  });
  const unique = [...new Set(parsed)];
  const named = idsAre(unique);
  return transaction(db, async (tx) => {
    await lockProductsOf(tx, named);
    await lockRules(tx, named);
    const found = await loadAll(tx, named);
    const missing = unique.filter((id) => !found.some((r) => r.rule.id === id)).sort().map((id) => new RuleNotFound(id).message);
    await moveAll(tx, found, "archive", { ...input, reason }, [...refusals, ...missing]);
    return found.map((r) => r.rule.id);
  });
}

// Moves all the Rules, or none when any of them cannot move. Callers hold their locks and their products'.
async function moveAll(tx: SpaceTx, found: RuleRecord[], kind: MoveKind, { by, via, reason, refuse, seen = [] }: MoveInput, refusals: string[] = []): Promise<void> {
  const { to } = moveKinds[kind];
  // Ahead of the other refusals, which would speak of a Rule the person has not read.
  const changed = found.filter(({ rule }) => seen.some((entry) => entry.startsWith(`${rule.id}:`) && entry !== archiveSeen(rule)));
  if (kind === "archive" && changed.length > 0) throw new OutdatedPage(changed.map(({ rule }) => rule.id));
  // The same move again, as a double click or a retry sends it, changes nothing.
  const moving = found.filter(({ rule }) => {
    const last = rule.moves.at(-1);
    return !(last?.to === to && last.movedBy === by && last.reason === reason);
  });
  const prefixes = [...new Set(moving.map((m) => m.rule.product.prefix))].sort();
  const cited: string[] = [];
  // What was in effect before the move: a Rule that leaves or comes back can change which versions are.
  const before = await Promise.all(prefixes.map(async (prefix) => ({ prefix, records: await productRules(tx, prefix) })));
  if (to !== "active") {
    for (const { prefix, records } of before) {
      for (const { rule } of moving.filter((m) => m.rule.product.prefix === prefix)) {
        const citers = citersOf(records, rule.id).filter((c) => !found.some((f) => f.row === c.row));
        if (citers.length > 0) cited.push(`${rule.id} is cited by ${citers.map((c) => c.rule.id).join(", ")}.`);
      }
    }
  }
  const all = [...refusals, ...moving.flatMap(({ rule }) => refuse?.(rule, kind) ?? moveRefusal(rule, kind) ?? []), ...cited];
  if (all.length > 0) throw new InvalidRule(all.join(" "));
  const moves = await Promise.all(moving.map(async ({ row }) => ({ ruleId: row, to, reason: await tx.texts.seal(reason, movePlace(row)), movedBy: by, movedVia: via })));
  for (const some of inChunks(moves)) await tx.insert(ruleMoves).values(some);
  // Bringing a Rule back removes a mark too, so that one stored while it was set aside does not reappear.
  if (moving.length > 0) await tx.update(rules).set({ refinementBy: null, refinementVia: null }).where(among(rules.id, moving.map((m) => m.row)));
  if (to === "archived" && moving.length > 0) await markDependents(tx, moving.map((m) => m.row), { by, via });
  for (const { prefix, records } of before) await markFollowers(tx, prefix, records, by, via);
  if (to !== "active") return;
  // A Rule that comes back citing one that was set aside meanwhile needs a look (RULARK-287).
  for (const { row, rule } of moving) {
    const targets = await loadCited(tx, citationsOf(rule));
    if (targets.some((t) => t.rule.place !== "active")) await tx.update(rules).set({ refinementBy: by, refinementVia: via }).where(eq(rules.id, row));
  }
}

// product: the prefix of one. Left out, the call is refused with the products to choose from.
export async function listAreas(db: SpaceDb, product: string | undefined): Promise<string[]> {
  const { id } = await findProduct(db, product);
  const rows = await db.selectDistinct({ area: rules.area }).from(rules).where(eq(rules.productId, id)).orderBy(asc(rules.area));
  return rows.map((r) => r.area);
}

// Every Rule in every place, with all its versions, by product, then by Area and then by id.
export async function listRuleRecords(db: SpaceDb): Promise<RuleRecord[]> {
  const order = ({ rule: { product, area } }: RuleRecord) => [product.name.toLowerCase(), product.prefix, area];
  return (await loadAll(db)).sort((a, b) => {
    const [first, second] = [order(a), order(b)];
    const differs = first.findIndex((part, i) => part !== second[i]);
    return differs === -1 ? 0 : first[differs]! < second[differs]! ? -1 : 1;
  });
}

// The Rules of a product in one place, by id, with the sentence in effect, or else the waiting one, or else the pending one.
export async function listRules(db: SpaceDb, { product, area, place = "active", text = "", markedForRefinement = false }: { product: string | undefined; area?: string; place?: Place; text?: string; markedForRefinement?: boolean }): Promise<RuleSummary[]> {
  const { id } = await findProduct(db, product);
  const records = await loadAll(db, and(eq(rules.productId, id), area ? eq(rules.area, area) : undefined));
  return records
    .filter(({ rule }) => rule.place === place && (!markedForRefinement || rule.refinement !== null) && mentions(rule, text))
    .map(({ rule }) => ({
      id: rule.id,
      area: rule.area,
      sentence: (rule.approved ?? rule.waiting ?? rule.pending)!.sentence,
      status: rule.status,
      place: rule.place,
      priority: rule.priority,
      markedForRefinement: rule.refinement !== null,
      ...(rule.waiting && { waitingFor: rule.waitingFor }),
      lastMove: rule.moves.at(-1) ?? null,
      marks: rule.marks,
    }));
}

export interface OpenQuestion extends Pick<Question, "id" | "reason" | "askedBy" | "askedVia" | "askedAt"> {
  ruleId: string;
  area: string;
  version: number;
}

// Only of the active Rules, since a question on a Rule set aside cannot be answered.
export async function listOpenQuestions(db: SpaceDb, product: string | undefined): Promise<OpenQuestion[]> {
  const { id } = await findProduct(db, product);
  return (await loadAll(db, eq(rules.productId, id)))
    .filter(({ rule }) => rule.place === "active")
    .flatMap(({ rule }) =>
      openQuestions(rule).map(({ version, question: { id, reason, askedBy, askedVia, askedAt } }) => ({ ruleId: rule.id, area: rule.area, version, id, reason, askedBy, askedVia, askedAt })),
    );
}
