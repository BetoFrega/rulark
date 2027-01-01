import { hashOf } from "./tokens";

// Names the row that holds the link of a Rulark on one's own machine, by the hash of its token.
const PREFIX = "local-link:";
export const linkRow = async (token: string) => PREFIX + (await hashOf(token));

// The SQL that replaces the link of the last start with this one. It holds until the next start: a year is only a bound.
export const replaceLink = async (token: string) => [
  `delete from verifications where identifier like '${PREFIX}%'`,
  `insert into verifications (id, identifier, value, expires_at) values ('local-link', '${await linkRow(token)}', '', ${Date.now() + 365 * 86_400_000})`,
];
