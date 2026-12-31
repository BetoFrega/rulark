import { describe, expect, it } from "vitest";
import { createApp } from "../src/app";
import { pages } from "../src/docs/pages";
import { createDocsApp } from "../src/web/docs";
import { withTestDb } from "./db";

const addresses = Object.keys(pages).map((name) => (name === "README" ? "/docs" : `/docs/${name}`));
const signIn = { baseUrl: "https://rulark.test", secret: "s".repeat(32), github: { clientId: "id", clientSecret: "secret" }, allowedGithubIds: new Set(["1"]) };

describe("documentation", () => {
  it("opens every page without signing in (RULARK-273 v1)", async () => {
    const { db, close } = await withTestDb();
    // Better Auth logs when the test closes the database under its startup.
    const app = createApp({ db, log: () => {}, signIn });
    for (const address of addresses) expect((await app.request(signIn.baseUrl + address)).status, address).toBe(200);
    await close();
  });

  it("gives each page as Markdown at its address ending in .md (RULARK-274 v1)", async () => {
    const app = createDocsApp();
    for (const address of addresses) {
      const response = await app.request(`${address}.md`);
      expect(response.headers.get("content-type"), address).toBe("text/markdown; charset=UTF-8");
      expect(await response.text()).toMatch(/^# /);
    }
  });

  it("every link between pages, and to a heading, leads somewhere (RULARK-273 v1)", async () => {
    const app = createDocsApp();
    for (const address of addresses) {
      const html = await (await app.request(address)).text();
      for (const [, href] of html.matchAll(/href="(\/docs[^"]*)"/g)) {
        const [path, heading] = href!.split("#");
        const response = await app.request(path!);
        expect(response.status, `${address} → ${href}`).toBe(200);
        if (heading) expect(await response.text(), `${address} → ${href}`).toContain(`id="${heading}"`);
      }
    }
  });

  it("answers a mistyped address without asking anyone to sign in (RULARK-273 v1)", async () => {
    const app = createDocsApp();
    expect((await app.request("/docs/")).headers.get("location")).toBe("/docs");
    expect((await app.request("/docs/how-to/see-what-is-built/")).headers.get("location")).toBe("/docs/how-to/see-what-is-built");
    expect((await app.request("/docs/nothing")).status).toBe(404);
  });
});
