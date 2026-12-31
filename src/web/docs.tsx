import { Hono } from "hono";
import { raw } from "hono/html";
import { Marked, Renderer } from "marked";
import { pages } from "../docs/pages";
import { Brand, Document } from "./layout";

// The documentation in docs/guide, open to anyone: each page under /docs, and as Markdown at the same address ending in .md.
const REPOSITORY = "https://github.com/BetoFrega/rulark/blob/main/";

const address = (name: string) => (name === "README" ? "/docs" : `/docs/${name}`);

// A link of a page as it works where the page is served. Links between pages stay inside /docs; one to a file of the
// repository that is not a page goes to GitHub.
export function served(from: string, href: string, markdown = false): string {
  if (/^([a-z]+:|#|\/)/.test(href)) return href;
  const url = new URL(href, `file:///docs/guide/${from}.md`);
  const name = url.pathname.replace(/^\/docs\/guide\/|\.md$/g, "");
  if (name in pages) return address(name) + (markdown ? ".md" : "") + url.hash;
  return REPOSITORY + url.pathname.slice(1) + url.hash;
}

const slug = (text: string) => text.toLowerCase().replace(/[^\p{L}\p{N}\- ]/gu, "").replaceAll(" ", "-");

function toHtml(name: string): string {
  const marked = new Marked();
  marked.use({
    renderer: {
      heading({ tokens, depth, text }) {
        return `<h${depth} id="${slug(text)}">${this.parser.parseInline(tokens)}</h${depth}>\n`;
      },
      link(token) {
        return Renderer.prototype.link.call(this, { ...token, href: served(name, token.href) });
      },
      // A wide table scrolls by itself, also with the keyboard, instead of widening the page.
      table(token) {
        return `<div class="wide" tabindex="0">${Renderer.prototype.table.call(this, token)}</div>`;
      },
    },
  });
  return marked.parse(pages[name]!, { async: false });
}

const toMarkdown = (name: string) => pages[name]!.replace(/\]\(([^)\s]+)\)/g, (_, href: string) => `](${served(name, href, true)})`);

const titleOf = (name: string) => /^# (.*)$/m.exec(pages[name]!)?.[1] ?? "Documentation";

export function createDocsApp(): Hono {
  const app = new Hono();
  app.get("/docs", () => page("README")!);
  app.get("/docs/", (c) => c.redirect("/docs", 301));
  // Answered here, so that a mistyped address does not ask anyone to sign in.
  app.get("/docs/*", (c) => {
    const path = c.req.path.slice("/docs/".length);
    if (path.endsWith("/")) return c.redirect(c.req.path.slice(0, -1), 301);
    return page(path) ?? c.text("There is no documentation page at this address. The index is at /docs.", 404);
  });
  app.get("/docs.md", () => page("README.md")!);
  return app;
}

function page(path: string): Response | undefined {
  const markdown = path.endsWith(".md");
  const name = markdown ? path.slice(0, -3) : path;
  if (!Object.hasOwn(pages, name)) return undefined;
  if (markdown) return new Response(toMarkdown(name), { headers: { "content-type": "text/markdown; charset=UTF-8" } });
  const html = (
    <Document title={titleOf(name)}>
      <header class="top">
        <Brand />
        {name !== "README" && (
          <a class="settings" href="/docs">
            Documentation
          </a>
        )}
      </header>
      <main class="page doc">
        {raw(toHtml(name))}
        <p class="soft">
          <a href={name === "README" ? "/docs.md" : `/docs/${name}.md`}>This page as Markdown</a>
        </p>
      </main>
    </Document>
  );
  return new Response(String(html), { headers: { "content-type": "text/html; charset=UTF-8" } });
}
