import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { personalData } from "../src/core/account";
import { accountsIn, askAccountDeletion, deletionPlan, refusalText } from "../src/core/account-deletion";
import { reachOf } from "../src/core/spaces";
import type { SpaceDb } from "../src/core/texts";
import { oauthClients, oauthConsents, oauthRefreshTokens, spaceMembers, spaceRoles, spaces, users } from "../src/db/schema";
import { createApp } from "../src/app";
import { products } from "../src/db/space-schema";
import * as rules from "../src/core/rules";
import { withTestDb } from "./db";
import { failOnLog } from "./mcp-client";

let db: SpaceDb;
let close: () => Promise<void>;
beforeEach(async () => {
  ({ db, close } = await withTestDb());
});
afterEach(() => close());

async function person(id: string, roles: ("writes" | "administers")[] = []) {
  await db.insert(users).values({ id, name: id, email: `${id}@example.com`, githubLogin: id });
  await db.insert(spaceMembers).values({ spaceId: 1, userId: id });
  for (const role of roles) await db.insert(spaceRoles).values({ spaceId: 1, userId: id, role, givenBy: "Bruno" });
}

async function allow(userId: string, clientId: string, at: Date) {
  await db.insert(oauthClients).values({ id: clientId, clientId, name: `Agent ${clientId}`, redirectUris: [] }).onConflictDoNothing();
  await db.insert(oauthConsents).values({ id: `${userId}-${clientId}`, userId, clientId, scopes: [], createdAt: at });
  await db.insert(oauthRefreshTokens).values({ id: `r-${userId}-${clientId}`, token: `refresh-${userId}-${clientId}`, userId, clientId, scopes: [] });
}

describe("the person's own account", () => {
  it("gives the person their own data and what they did, without tokens or other people (RULARK-219)", async () => {
    await person("Ana", ["writes"]);
    await person("Bruno", ["writes"]);
    await allow("Ana", "one", new Date());
    const { id } = await rules.createRule(db, { product: "SHOP", area: "Rules", sentence: "A sentence." }, { by: "Ana", via: "web" });
    await rules.askQuestion(db, id, { version: 1, reason: "Why?", by: "Bruno", via: "web" });

    const data = await personalData(db, reachOf(db, { login: "Ana", userId: "Ana" }, "web"), { login: "Ana", userId: "Ana" });

    expect(data.profile).toMatchObject({ email: "Ana@example.com", githubLogin: "Ana" });
    expect(data.agents.map((a) => a.name)).toEqual(["Agent one"]);
    const text = JSON.stringify(data);
    expect(text).not.toContain("Bruno");
    expect(text).not.toContain("refresh-Ana");
    expect(data.spaces[0]!.activity!.map(({ rule, action }) => [rule, action])).toEqual([[id, "wrote a version"]]);
  });

  it("downloads a whole space with every Rule and its history (RULARK-220)", async () => {
    const { id } = await rules.createRule(db, { product: "SHOP", area: "Rules", sentence: "Kept in the file." }, { by: "Ana", via: "web" });

    const response = await createApp({ db, log: failOnLog }).request("/settings/space/data.json");

    expect(response.headers.get("content-disposition")).toBe('attachment; filename="rulark-space-1.json"');
    expect(await response.json()).toMatchObject({ format: "rulark.space/1", rules: [{ id, versions: [{ number: 1, sentence: "Kept in the file." }] }] });
  });
});

describe("what holds the deletion of an account back", () => {
  it("names each space with the way out of it: scheduled or blocked (RULARK-218 v2)", async () => {
    await person("Ana", ["administers"]);
    const refusal = async () => refusalText(await deletionPlan(db, accountsIn(db).standingIn, "Ana"));

    await db.update(spaces).set({ deletesAt: new Date() });
    expect(await refusal()).toContain("The deletion of Rulark is scheduled: wait until it is erased, or delete it now.");

    await db.update(spaces).set({ blockedAt: new Date() });
    expect(await refusal()).toContain("The operator blocked Rulark: nobody can hand it over or delete it until it is unblocked.");
    await expect(askAccountDeletion(db, accountsIn(db).standingIn, "Ana")).rejects.toThrow("The operator blocked Rulark");
  });
});

describe("the personal file after access is lost", () => {
  it("leaves out what a space no longer shows the person (RULARK-219)", async () => {
    await person("Ana");
    await rules.createRule(db, { product: "SHOP", area: "Rules", sentence: "A sentence." }, { by: "Ana", via: "web" });
    await db.update(products).set({ restricted: true });
    await db.update(spaceMembers).set({ whole: false });

    const hidden = await personalData(db, reachOf(db, { login: "Ana", userId: "Ana" }, "web"), { login: "Ana", userId: "Ana" });
    expect(hidden.spaces[0]!.activity).toEqual([]);

    await db.delete(spaceMembers);
    expect((await personalData(db, reachOf(db, { login: "Ana", userId: "Ana" }, "web"), { login: "Ana", userId: "Ana" })).spaces).toEqual([]);
  });
});
