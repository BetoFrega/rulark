// The Terms of Service and Privacy Notice of Rulark Cloud, and when a new version of them asks for a new agreement.
import type { Child } from "hono/jsx";

export interface TermsVersion {
  version: number;
  // YYYY-MM-DD, in UTC.
  publishedOn: string;
  effectiveOn: string;
  // False for a change that alters nothing a person agreed to, such as a spelling fix.
  needsAgreement: boolean;
  // This version says Rulark Cloud is going to close.
  closing?: boolean;
  // What changed since the previous version.
  changes: string;
  terms: Child;
  privacy: Child;
}

// Oldest first. A text enters here only after Beto Frega approved it; while this is empty, nobody is asked to agree.
export const TERMS: TermsVersion[] = [];

export const NOTICE_DAYS = 15;
export const CLOSING_DAYS = 30;
// The emails go out once a day, so a version published after that run has its email sent the next day.
const RUN_DAYS = 1;

export const daysBetween = (from: string, to: string) => (Date.parse(to) - Date.parse(from)) / (24 * 60 * 60 * 1000);

// Refuses to publish a version that gives people too little time (CLOUD-040).
export function checkNotice(versions: TermsVersion[]): void {
  for (const [before, v] of versions.slice(1).entries()) {
    // Versions take effect in order, or agreeing to a later one would count for one not yet in effect.
    if (v.effectiveOn < versions[before]!.effectiveOn) throw new Error(`Version ${v.version} of the Terms cannot take effect before the one it follows`);
    const least = v.closing ? CLOSING_DAYS : v.needsAgreement ? NOTICE_DAYS + RUN_DAYS : 0;
    if (!(daysBetween(v.publishedOn, v.effectiveOn) >= least)) throw new Error(`Version ${v.version} of the Terms has to take effect at least ${least} days after it is published`);
  }
}

export const today = (now = new Date()) => now.toISOString().slice(0, 10);

// The version in effect: its text is what a person reads and agrees to.
export const inEffect = (versions: TermsVersion[], day = today()) => versions.findLast((v, i) => i === 0 || v.effectiveOn <= day);

// The oldest version whose agreement still counts.
export const agreementNeeded = (versions: TermsVersion[], day = today()) => versions.findLast((v, i) => i === 0 || (v.needsAgreement && v.effectiveOn <= day))?.version;
