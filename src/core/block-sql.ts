// What src/core/blocks.ts does for the operator, as the SQL that Wrangler runs on D1 from outside the Worker. It answers the name of
// what it changed, and no row when it found nothing.
export function blockSql(kind: "person" | "space", named: string, blocked: boolean): string {
  const name = named.trim().toLowerCase();
  // It goes into the text of the command. A login of GitHub, a prefix and an id have nothing else.
  if (!/^[a-z0-9_-]+$/.test(name)) throw new Error(`${named} is neither a GitHub login, nor a prefix or an id of a space.`);
  const at = blocked ? Date.now() : "null";
  if (kind === "person") return `update users set blocked_at = ${at} where lower(github_login) = '${name}' returning github_login as name`;
  const which = /^\d{1,9}$/.test(name) ? name : `(select space_id from space_prefixes where prefix = '${name.toUpperCase()}')`;
  return `update spaces set blocked_at = ${at} where id = ${which} returning name`;
}
