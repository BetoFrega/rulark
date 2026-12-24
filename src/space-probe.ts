import type pg from "pg";

// Temporary, for ticket 01 of slice 5: checks through the deployed Hyperdrive and Neon that spaces can be created and kept
// apart as ADR 0005 decides, before any data moves. It works only in schemas and roles of its own, and drops them.
// The pull request that moves the products into a space deletes this file.

const PREFIX = "rulark_probe_";
export const SPACE_PROBE_PATH = "/space-probe";

// SHA-256 of the key that runs the probe; the key itself is only with who runs it.
const KEY_SHA256 = "f45c0d00d1bd0b74b1b5567ba6acedbc4cd5ae1f2c4ef79cc71c33c071d44ac9";

export async function mayProbe(request: Request, keySha256 = KEY_SHA256): Promise<boolean> {
  const key = request.headers.get("x-probe-key");
  if (!key) return false;
  const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(key)));
  return [...digest].map((byte) => byte.toString(16).padStart(2, "0")).join("") === keySha256;
}

// Each check has the answer of the database, or the code and message of its refusal.
export async function probeSpaces(client: pg.Client): Promise<Record<string, unknown>> {
  const run = `${PREFIX}${crypto.randomUUID().slice(0, 8)}`;
  const [a, b, shared] = [`${run}_a`, `${run}_b`, `${run}_shared`];
  const checks: Record<string, unknown> = {};
  const check = async (name: string, sql: string) => {
    try {
      const results = [await client.query(sql)].flat();
      checks[name] = results.at(-1)!.rows[0] ?? "done";
    } catch (error) {
      const { code, message } = error as { code?: string; message: string };
      checks[name] = { refused: code ?? null, message };
    }
  };
  const inSpace = (role: string, space: string, sql: string) =>
    `begin; set local role ${role}; set local search_path = ${space}; set local rulark.space = '${space}'; ${sql}`;

  try {
    await check("server", "select current_setting('server_version') as version, current_user as role, rolcreaterole, rolbypassrls from pg_roles where rolname = current_user");
    await check(
      "define",
      `begin;
      create role ${shared} nologin;
      grant ${shared} to current_user;
      create function public.${run}(space text) returns void language plpgsql security definer set search_path = pg_catalog as $$
      begin
        execute format('create role %I nologin', space);
        execute format('grant %I to %I', space, session_user);
        execute format('create schema %I', space);
        execute format('create table %I.notes (id serial primary key, body text not null)', space);
        execute format('alter table %I.notes enable row level security', space);
        execute format('create policy own_space on %I.notes using (current_setting(''rulark.space'', true) = %L)', space, space);
        execute format('grant usage on schema %I to %I, ${shared}', space, space);
        execute format('grant select, insert, update, delete on %I.notes to %I, ${shared}', space, space);
        execute format('grant usage on sequence %I.notes_id_seq to %I, ${shared}', space, space);
      end $$;
      revoke execute on function public.${run}(text) from public;
      commit`,
    );
    if (failed("define")) await client.query("rollback");
    await check("createSpaces", `select public.${run}('${a}'), public.${run}('${b}')`);
    // A row to find: without it, reading the other space would answer 0 with or without a policy.
    await check("seed the other space", `insert into ${b}.notes (body) values ('b')`);
    for (const [kind, role] of [["ownRole", a], ["sharedRole", shared]] as const) {
      await check(`${kind}: writes and reads its space`, inSpace(role, a, "insert into notes (body) values ('a'); select count(*)::int as notes, current_user as role, pg_backend_pid() as connection from notes"));
      await client.query("commit").catch(() => client.query("rollback"));
      await check(`${kind}: reads the other space`, inSpace(role, a, `select count(*)::int as notes from ${b}.notes`));
      await client.query("rollback");
      await check(`${kind}: writes the other space`, inSpace(role, a, `insert into ${b}.notes (body) values ('x')`));
      await client.query("rollback");
      await check(`${kind}: reads people`, inSpace(role, a, "select count(*)::int as users from public.users"));
      await client.query("rollback");
      await check(`${kind}: creates a schema`, inSpace(role, a, `create schema ${run}_c`));
      await client.query("rollback");
    }
    await check("no space chosen", "select count(*) from notes");
    await check("after the transactions", "select current_user as role, current_setting('search_path') as search_path, current_setting('rulark.space', true) as space, pg_backend_pid() as connection");
  } finally {
    // Through check, so a lost connection still returns the answers so far.
    await check("cleanup: rollback", "rollback");
    for (const sql of [
      `drop schema if exists ${a} cascade`,
      `drop schema if exists ${b} cascade`,
      `drop function if exists public.${run}(text)`,
      `drop role if exists ${a}`,
      `drop role if exists ${b}`,
      `drop role if exists ${shared}`,
    ]) {
      await check(`cleanup: ${sql.replace(run, "")}`, sql);
    }
    await check(
      "left behind",
      // Every run counts, so an interrupted one shows here.
      `select (select count(*)::int from pg_roles where starts_with(rolname, '${PREFIX}')) as roles,
        (select count(*)::int from pg_namespace where starts_with(nspname, '${PREFIX}')) as schemas,
        (select count(*)::int from pg_proc where starts_with(proname, '${PREFIX}')) as functions`,
    );
  }
  return checks;

  function failed(name: string): boolean {
    const result = checks[name];
    return typeof result === "object" && result !== null && "refused" in result;
  }
}
