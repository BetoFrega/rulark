import { and, asc, eq, exists, inArray, notLike, or, type SQL, sql } from "drizzle-orm";
import type { AnyPgColumn } from "drizzle-orm/pg-core";
import type { Db } from "../db/client";
import { spaces } from "../db/schema";
import { approvalWithdrawals, deltaTakes, ruleMoves, rules, ruleVersions, versionQuestions } from "../db/space-schema";
import { answerPlace, approvalOutcomePlace, approvalReasonPlace, movePlace, questionPlace, releasePlace, sealVersion, type Tx } from "./rules";
import { inSpace } from "./spaces";
import { type Encryption, isSealed, SEALED, type Texts, textsOf } from "./texts";

// Encrypts the readable text of up to limit Rules in each space. Answers how many Rules it changed, 0 when no readable text is left,
// and what failed: a space that fails stays as it was and does not stop the others. Each space is one transaction, so stopping
// halfway loses nothing and the next call goes on.
export async function encryptTexts(db: Db, encryption: Encryption, limit: number): Promise<{ changed: number; failures: { space: number; error: unknown }[] }> {
  let changed = 0;
  const failures: { space: number; error: unknown }[] = [];
  for (const { id, textKey } of await db.select({ id: spaces.id, textKey: spaces.textKey }).from(spaces).orderBy(asc(spaces.id))) {
    try {
      const texts = checked(await textsOf(db, id, textKey, encryption));
      changed += await inSpace(db, id, (tx) => encryptSpace(tx, texts, limit));
    } catch (error) {
      failures.push({ space: id, error });
    }
  }
  return { changed, failures };
}

// The database lets a text be encrypted only once, so each one is opened before it replaces the readable text.
function checked(texts: Texts): Texts {
  return {
    ...texts,
    seal: async (text, place) => {
      const sealed = await texts.seal(text, place);
      if (!isSealed(sealed) || (await texts.open(sealed, place)) !== text) throw new Error(`The encrypted text of ${place} does not open to the text it replaces.`);
      return sealed;
    },
  };
}

async function encryptSpace(tx: Tx, texts: Texts, limit: number): Promise<number> {
  const readable = (...columns: AnyPgColumn[]): SQL => or(...columns.map((column) => notLike(column, `${SEALED}%`)))!;
  const ofRule = (table: typeof ruleVersions | typeof ruleMoves | typeof deltaTakes, where: SQL) => exists(tx.select({ one: sql`1` }).from(table).where(and(eq(table.ruleId, rules.id), where)));
  const readableQuestion = tx
    .select({ one: sql`1` })
    .from(versionQuestions)
    .innerJoin(ruleVersions, eq(ruleVersions.id, versionQuestions.versionId))
    .where(and(eq(ruleVersions.ruleId, rules.id), readable(versionQuestions.reason, versionQuestions.answer)));
  const readableWithdrawal = tx
    .select({ one: sql`1` })
    .from(approvalWithdrawals)
    .innerJoin(ruleVersions, eq(ruleVersions.id, approvalWithdrawals.versionId))
    .where(and(eq(ruleVersions.ruleId, rules.id), readable(approvalWithdrawals.reason, approvalWithdrawals.outcomeReason)));
  // Every write to a Rule locks its row first, so this does too, or the two could wait for each other.
  const found = await tx
    .select({ id: rules.id, idempotencyKey: rules.idempotencyKey })
    .from(rules)
    .where(
      or(
        readable(rules.idempotencyKey),
        ofRule(ruleVersions, or(readable(ruleVersions.sentence, ruleVersions.reason, ruleVersions.changeReason, ruleVersions.withdrawnReason), sql`jsonb_typeof(${ruleVersions.examples}) = 'array'`)!),
        exists(readableQuestion),
        exists(readableWithdrawal),
        ofRule(ruleMoves, readable(ruleMoves.reason)),
        ofRule(deltaTakes, readable(deltaTakes.releaseReason)),
      ),
    )
    .orderBy(asc(rules.id))
    .limit(limit)
    .for("update");
  if (found.length === 0) return 0;
  // Until this transaction ends, the database lets the readable text of a settled version become encrypted.
  await tx.execute(sql`set local rulark.encrypting = 'on'`);
  const ids = found.map((rule) => rule.id);
  const isReadable = (text: string | null): text is string => text !== null && !isSealed(text);

  for (const { id, idempotencyKey } of found) {
    if (isReadable(idempotencyKey)) await tx.update(rules).set({ idempotencyKey: (await texts.keyForms(idempotencyKey))[0] }).where(eq(rules.id, id));
  }
  const versions = await tx.select().from(ruleVersions).where(inArray(ruleVersions.ruleId, ids));
  for (const { id, ruleId, number, sentence, examples, reason, changeReason, withdrawnReason } of versions) {
    const texted = Object.entries({ sentence, reason, changeReason, withdrawnReason }).filter(([, text]) => isReadable(text));
    const left = { ...Object.fromEntries(texted), ...(Array.isArray(examples) && { examples }) };
    if (Object.keys(left).length > 0) await tx.update(ruleVersions).set(await sealVersion(texts, { row: ruleId, number }, left)).where(eq(ruleVersions.id, id));
  }
  for (const { id, versionId, reason, answer } of await tx.select().from(versionQuestions).where(inArray(versionQuestions.versionId, versions.map((version) => version.id)))) {
    const left = {
      ...(isReadable(reason) && { reason: await texts.seal(reason, questionPlace(versionId)) }),
      ...(isReadable(answer) && { answer: await texts.seal(answer, answerPlace(id)) }),
    };
    if (Object.keys(left).length > 0) await tx.update(versionQuestions).set(left).where(eq(versionQuestions.id, id));
  }
  for (const { id, versionId, reason, outcomeReason } of await tx.select().from(approvalWithdrawals).where(inArray(approvalWithdrawals.versionId, versions.map((version) => version.id)))) {
    const left = {
      ...(isReadable(reason) && { reason: await texts.seal(reason, approvalReasonPlace(versionId)) }),
      ...(isReadable(outcomeReason) && { outcomeReason: await texts.seal(outcomeReason, approvalOutcomePlace(versionId)) }),
    };
    if (Object.keys(left).length > 0) await tx.update(approvalWithdrawals).set(left).where(eq(approvalWithdrawals.id, id));
  }
  for (const { id, ruleId, reason } of await tx.select().from(ruleMoves).where(inArray(ruleMoves.ruleId, ids))) {
    if (isReadable(reason)) await tx.update(ruleMoves).set({ reason: await texts.seal(reason, movePlace(ruleId)) }).where(eq(ruleMoves.id, id));
  }
  for (const { id, ruleId, releaseReason } of await tx.select().from(deltaTakes).where(inArray(deltaTakes.ruleId, ids))) {
    if (isReadable(releaseReason)) await tx.update(deltaTakes).set({ releaseReason: await texts.seal(releaseReason, releasePlace(ruleId)) }).where(eq(deltaTakes.id, id));
  }
  return found.length;
}
