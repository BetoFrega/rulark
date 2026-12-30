import { and, eq, isNotNull, isNull, type SQL } from "drizzle-orm";
import { atomically, type Db } from "../db/client";
import { spaces } from "../db/schema";
import type { Tx } from "./rules";

// How the text that people write in one space is stored (ADR 0006). place says where a text belongs: its column, and its version
// or Rule. A text stored in one place does not open in another.
export interface Texts {
  seal(text: string, place: string): Promise<string>;
  open(stored: string, place: string): Promise<string>;
  // What can stand for an idempotency key in the database, which has to compare it. New ones are stored as the first.
  keyForms(key: string): Promise<[string, ...string[]]>;
}

interface SpaceView {
  texts: Texts;
  // The products to work with, as a condition on the table products; undefined for all of them. Every query that reads products
  // or Rules applies it (src/core/access.ts).
  visible: SQL | undefined;
}

// The tables of one space, with the way to store its texts and the products that the person sees.
export type SpaceDb = (Db | Tx) & SpaceView;
export type SpaceTx = Tx & SpaceView;

export function viewOf<T extends Db | Tx>(q: T, { texts, visible }: SpaceView): T & SpaceView {
  return Object.assign(q, { texts, visible });
}

export function transaction<T>(db: SpaceDb, work: (tx: SpaceTx) => Promise<T>): Promise<T> {
  return atomically(db, (tx) => work(viewOf(tx, db)));
}

export interface Encryption {
  masterKey: string;
  // false: opens what is encrypted and stores new text readable, so that every running version can read it.
  sealing: boolean;
}

// Rulark trims every text that people write, so none starts with a space, whichever version stored it.
export const SEALED = " enc:1:";

export const isSealed = (stored: string): boolean => stored.startsWith(SEALED);

// For a Rulark without sign-in, on the person's own machine.
export const readableTexts: Texts = {
  seal: async (text) => text,
  open: async (stored) => {
    if (isSealed(stored)) throw new Error("This text is encrypted, and Rulark has no key of its space.");
    return stored;
  },
  keyForms: async (key) => [key],
};

// sealedKey: the key of the space as its row in spaces keeps it, or null before a Rulark with the master key opens the space for the first time. The key is
// made before any text is encrypted, so a request that is reading when the first encrypted text arrives already has it.
export async function textsOf(db: Db, space: number, sealedKey: string | null, encryption: Encryption | undefined): Promise<Texts> {
  if (!encryption) {
    if (sealedKey !== null) throw new Error("This space has a key for its text, which only a Rulark with sign-in and the master key opens.");
    return readableTexts;
  }
  const { masterKey, sealing } = encryption;
  const master = await masterCipher(masterKey);
  const openKey = (id: number, stored: string): Promise<string> =>
    open(master, stored, keyPlace(id)).catch(() => {
      throw new Error(`RULARK_MASTER_KEY does not open the key of space ${id}. Set it to the master key that encrypted this Rulark's text.`);
    });
  let stored = sealedKey;
  if (stored === null) {
    // A wrong master key must not encrypt anything, so it has to open the key of another space first.
    const [other] = await db.select({ id: spaces.id, textKey: spaces.textKey }).from(spaces).where(isNotNull(spaces.textKey)).limit(1);
    if (other) await openKey(other.id, other.textKey!);
    stored = await createKey(db, space, await seal(master, toBase64(crypto.getRandomValues(new Uint8Array(32))), keyPlace(space)));
  }
  const spaceKey = await openKey(space, stored);
  const derive = await derivation(fromBase64(spaceKey), "texts");
  const cipher = await cipherOf(derive);
  return {
    seal: (text, at) => (sealing ? seal(cipher, text, at) : Promise.resolve(text)),
    // Text from before encryption is still readable.
    open: (text, at) => (isSealed(text) ? open(cipher, text, at) : Promise.resolve(text)),
    keyForms: async (key) => {
      const mac = await derive("hash", { name: "HMAC", hash: "SHA-256", length: 256 }, ["sign"]);
      const hash = SEALED + toBase64(new Uint8Array(await crypto.subtle.sign("HMAC", mac, new TextEncoder().encode(key))));
      return sealing ? [hash, key] : [key, hash];
    },
  };
}

const keyPlace = (space: number) => `spaces.text_key ${space}`;

// Of two requests that create the key of a space at once, the first one's stays.
async function createKey(db: Db, space: number, sealedKey: string): Promise<string> {
  await db.update(spaces).set({ textKey: sealedKey }).where(and(eq(spaces.id, space), isNull(spaces.textKey)));
  const [row] = await db.select({ textKey: spaces.textKey }).from(spaces).where(eq(spaces.id, space));
  return row!.textKey!;
}

async function masterCipher(masterKey: string): Promise<CryptoKey> {
  return cipherOf(await derivation(new TextEncoder().encode(masterKey), "space keys"));
}

type Derive = (info: "encrypt" | "hash", algorithm: AesKeyGenParams | HmacKeyGenParams, usages: KeyUsage[]) => Promise<CryptoKey>;

async function derivation(secret: Uint8Array<ArrayBuffer>, use: string): Promise<Derive> {
  const base = await crypto.subtle.importKey("raw", secret, "HKDF", false, ["deriveKey"]);
  return (info, algorithm, usages) =>
    crypto.subtle.deriveKey({ name: "HKDF", hash: "SHA-256", salt: new Uint8Array(), info: new TextEncoder().encode(`rulark ${use} ${info}`) }, base, algorithm, false, usages);
}

const cipherOf = (derive: Derive) => derive("encrypt", { name: "AES-GCM", length: 256 }, ["encrypt", "decrypt"]);

const IV_BYTES = 12;

async function seal(key: CryptoKey, text: string, place: string): Promise<string> {
  const iv = crypto.getRandomValues(new Uint8Array(IV_BYTES));
  const sealed = await crypto.subtle.encrypt({ name: "AES-GCM", iv, additionalData: new TextEncoder().encode(place) }, key, new TextEncoder().encode(text));
  const bytes = new Uint8Array(IV_BYTES + sealed.byteLength);
  bytes.set(iv);
  bytes.set(new Uint8Array(sealed), IV_BYTES);
  return SEALED + toBase64(bytes);
}

async function open(key: CryptoKey, stored: string, place: string): Promise<string> {
  try {
    const bytes = fromBase64(stored.slice(SEALED.length));
    const text = await crypto.subtle.decrypt({ name: "AES-GCM", iv: bytes.subarray(0, IV_BYTES), additionalData: new TextEncoder().encode(place) }, key, bytes.subarray(IV_BYTES));
    return new TextDecoder().decode(text);
  } catch (cause) {
    throw new Error(`The encrypted text at ${place} does not open`, { cause });
  }
}

// Buffer is not on every runtime (ADR 0002).
function toBase64(bytes: Uint8Array): string {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary);
}

function fromBase64(text: string): Uint8Array<ArrayBuffer> {
  const binary = atob(text);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
}
