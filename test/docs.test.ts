import { describe, expect, it } from "vitest";
import { createApp } from "../src/app";
import type { Log } from "../src/log";
import { pages } from "../src/docs/pages";
import { createDocsApp } from "../src/web/docs";
import { withTestDb } from "./db";

const addresses = Object.keys(pages).map((name) => (name === "README" ? "/docs" : `/docs/${name}`));
const signIn = { baseUrl: "https://rulark.test", secret: "s".repeat(32), github: { clientId: "id", clientSecret: "secret" }, allowedGithubIds: new Set(["1"]) };

describe("documentation", () => {
  it("opens a page without signing in, and leaves the database free (RULARK-273 v1)", async () => {
    const { db, close } = await withTestDb();
    const logged: Parameters<Log>[] = [];
    const app = createApp({ db, log: (...entry) => void logged.push(entry), signIn });
    expect((await app.request(signIn.baseUrl + "/docs")).status).toBe(200);
    // The Workers entry closes the connection once it has the response: Better Auth must be done with the database by then.
    await close();
    await new Promise((resolve) => setTimeout(resolve, 100));
    // Better Auth also warns about the test's secret.
    expect(logged.filter(([, fields]) => fields?.level === "error")).toEqual([]);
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
