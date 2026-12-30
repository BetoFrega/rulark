import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { agentAllowed, disconnectAgent, listAgents, personalData } from "../src/core/account";
import type { SpaceDb } from "../src/core/texts";
import { oauthAccessTokens, oauthClients, oauthConsents, oauthRefreshTokens, spaceMembers, spaceRoles, users } from "../src/db/schema";
import { createApp } from "../src/app";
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
  await db.insert(oauthAccessTokens).values({ id: `a-${userId}-${clientId}`, token: `access-${userId}-${clientId}`, userId, clientId, scopes: [] });
}

describe("the person's own account", () => {
  it("disconnects one agent of one person, with its tokens, and refuses its earlier tokens (RULARK-221)", async () => {
    await person("Ana");
    await person("Bruno");
    const at = new Date("2026-01-01T00:00:00Z");
    const seconds = at.getTime() / 1000;
    await allow("Ana", "one", at);
    await allow("Ana", "two", at);
    await allow("Bruno", "one", at);

    await disconnectAgent(db, "Ana", "one");

    expect((await listAgents(db, "Ana")).map((a) => a.name)).toEqual(["Agent two"]);
    expect((await listAgents(db, "Bruno")).map((a) => a.name)).toEqual(["Agent one"]);
    expect((await db.select().from(oauthRefreshTokens)).map((t) => t.id).sort()).toEqual(["r-Ana-two", "r-Bruno-one"]);
    expect(await agentAllowed(db, "Ana", "one", seconds)).toBe(false);
    expect(await agentAllowed(db, "Ana", "two", seconds)).toBe(true);
    // Allowed again later: the token from before stays refused.
    await db.insert(oauthConsents).values({ id: "again", userId: "Ana", clientId: "one", scopes: [], createdAt: new Date("2026-02-01T00:00:00Z") });
    expect(await agentAllowed(db, "Ana", "one", seconds)).toBe(false);
  });

  it("gives the person their own data and what they did, without tokens or other people (RULARK-219)", async () => {
    await person("Ana", ["writes"]);
    await person("Bruno", ["writes"]);
    await allow("Ana", "one", new Date());
    const { id } = await rules.createRule(db, { product: "SHOP", area: "Rules", sentence: "A sentence." }, { by: "Ana", via: "web" });
    await rules.askQuestion(db, id, { version: 1, reason: "Why?", by: "Bruno", via: "web" });

    const data = await personalData(db, { login: "Ana", userId: "Ana" });

    expect(data.profile).toMatchObject({ email: "Ana@example.com", githubLogin: "Ana" });
    expect(data.agents.map((a) => a.name)).toEqual(["Agent one"]);
    const text = JSON.stringify(data);
    expect(text).not.toContain("Bruno");
    expect(text).not.toContain("refresh-Ana");
    expect(text).not.toContain("access-Ana");
    expect(data.spaces[0]!.activity.map(({ rule, action }) => [rule, action])).toEqual([[id, "wrote a version"]]);
  });

  it("downloads a whole space with every Rule and its history (RULARK-220)", async () => {
    const { id } = await rules.createRule(db, { product: "SHOP", area: "Rules", sentence: "Kept in the file." }, { by: "Ana", via: "web" });

    const response = await createApp({ db, log: failOnLog }).request("/settings/space/data.json");

    expect(response.headers.get("content-disposition")).toBe('attachment; filename="rulark-space-1.json"');
    expect(await response.json()).toMatchObject({ format: "rulark.space/1", rules: [{ id, versions: [{ number: 1, sentence: "Kept in the file." }] }] });
  });
});
