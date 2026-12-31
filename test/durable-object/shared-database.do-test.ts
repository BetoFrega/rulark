import { env } from "cloudflare:workers";
import { applyD1Migrations } from "cloudflare:test";
import type { D1Database } from "@cloudflare/workers-types";
import { eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/d1";
import { expect, test } from "vitest";
import * as schema from "../../src/db/shared-sqlite-schema";

const { DB, MIGRATIONS } = env as unknown as { DB: D1Database; MIGRATIONS: Parameters<typeof applyD1Migrations>[1] };

test("D1 takes the migrations a deploy applies, and keeps the shared rows", async () => {
  await applyD1Migrations(DB as never, MIGRATIONS);
  const db = drizzle(DB, { schema });
  await db.insert(schema.users).values({ id: "u1", name: "Ana", email: "ana@example.com" });
  const [space] = await db.insert(schema.spaces).values({ name: "Acme" }).returning();
  await db.insert(schema.spaceMembers).values({ spaceId: space!.id, userId: "u1" });
  await expect(db.insert(schema.spaceMembers).values({ spaceId: space!.id, userId: "nobody" })).rejects.toThrow();
  await db.delete(schema.users).where(eq(schema.users.id, "u1"));
  expect(await db.select().from(schema.spaceMembers)).toEqual([]);
});
