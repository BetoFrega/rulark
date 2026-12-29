import { type Context, Hono } from "hono";
import { deleteCookie, getSignedCookie, setSignedCookie } from "hono/cookie";
import { csrf } from "hono/csrf";
import { z } from "zod";
import type { Extension, ExtensionContext } from "../extension";
import { describeError } from "../log";
import { errorPage, notFoundPage, type WebEnv } from "../web/routes";
import { addressOf, addressToConfirm, confirm, confirmationEmail, letInEmail, newLink } from "./email";
import { accountFor, authorizeUrl, WAITLIST_CALLBACK } from "./github";
import { ConfirmPage, EmailPage, InPage, JoinPage, Note, OperatorPage, ReviewPage, WaitingPage } from "./pages";
import { entry, isLetIn, join, letIn, queue } from "./waitlist";

// Who is waiting, which is not a session of Rulark; the link they came through; and the GitHub request under way.
const WAITING = "rulark_waiting";
const BROUGHT = "rulark_brought";
const STATE = "rulark_waitlist_state";

const DAY = 24 * 60 * 60;

function cookie(c: Context, maxAge: number) {
  return { path: "/", httpOnly: true, secure: new URL(c.req.url).protocol === "https:", sameSite: "Lax" as const, maxAge };
}

// A path of this site, so a crafted next cannot send the person elsewhere.
function localPath(value: unknown): string {
  return typeof value === "string" && /^\/(?![/\\])[\x21-\x7e]*$/.test(value) ? value : "/";
}

// An email error without its message, which can quote the address (OBSERVABILITY.md §4).
function unquoted(error: unknown) {
  return { code: error instanceof Error && "code" in error ? error.code : undefined, name: error instanceof Error ? error.name : typeof error };
}

interface Person {
  githubId: string;
  // The address GitHub verified.
  github: string | null;
}

async function signedInPerson(context: ExtensionContext, headers: Headers): Promise<Person | undefined> {
  const user = (await context.session(headers)) as { githubId?: string; email: string; emailVerified: boolean } | undefined;
  return user?.githubId ? { githubId: user.githubId, github: user.emailVerified ? user.email : null } : undefined;
}

// The person signed in, or else the one waiting.
async function whoIs(context: ExtensionContext, c: Context): Promise<Person | undefined> {
  const signedIn = await signedInPerson(context, c.req.raw.headers);
  if (signedIn) return signedIn;
  const githubId = await getSignedCookie(c, context.signIn.secret, WAITING);
  const waiting = githubId ? await entry(context.db, githubId) : undefined;
  return waiting && { githubId: waiting.githubId, github: waiting.githubEmail };
}

function openRoutes(context: ExtensionContext): Hono {
  const { db, log, signIn, sendEmail } = context;
  const app = new Hono();
  app.onError(errorPage(log));
  app.use("/waitlist/*", csrf());
  app.use("/waitlist", csrf());
  app.use("/email/*", csrf());
  app.use("/email", csrf());

  app.get("/waitlist", async (c) => {
    const ref = c.req.query("ref");
    if (ref !== undefined && /^[0-9a-f]{16}$/.test(ref)) {
      setCookie(c, BROUGHT, ref);
      return c.redirect("/waitlist", 303);
    }
    const githubId = await getSignedCookie(c, signIn.secret, WAITING);
    const mine = githubId ? await entry(db, githubId) : undefined;
    if (!mine) return c.html(<JoinPage failed={c.req.query("failed") !== undefined} />);
    if (mine.letInAt) return c.html(<InPage />);
    const address = (await addressOf(db, mine.githubId))?.confirmed;
    if (!address) return c.redirect("/email?next=/waitlist", 303);
    const { place, points } = (await queue(db)).find((w) => w.githubId === mine.githubId)!;
    return c.html(<WaitingPage login={mine.githubLogin} place={place} points={points} address={address} link={`${signIn.baseUrl}/waitlist?ref=${mine.linkCode}`} />);
  });

  function setCookie(c: Context, name: string, value: string) {
    // Long enough to think about it and come back to the link.
    c.header("set-cookie", `${name}=${value}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${7 * DAY}${new URL(c.req.url).protocol === "https:" ? "; Secure" : ""}`, { append: true });
  }

  app.post("/waitlist/join", async (c) => {
    const state = crypto.randomUUID();
    await setSignedCookie(c, STATE, state, signIn.secret, cookie(c, 10 * 60));
    return c.redirect(authorizeUrl(signIn, state), 303);
  });

  app.get(WAITLIST_CALLBACK, async (c) => {
    const { code, state } = c.req.query();
    const expected = await getSignedCookie(c, signIn.secret, STATE);
    deleteCookie(c, STATE, { path: "/" });
    if (!code || !expected || state !== expected) return c.redirect("/waitlist?failed=1", 303);
    let account;
    try {
      account = await accountFor(signIn, code);
    } catch (error) {
      log("waitlist.github_failed", { error: describeError(error) });
      return c.redirect("/waitlist?failed=1", 303);
    }
    if (signIn.allowedGithubIds.has(account.githubId) || (await isLetIn(db, account.githubId))) return c.redirect("/sign-in", 303);
    const ref = c.req.header("cookie")?.match(new RegExp(`(?:^|; )${BROUGHT}=([0-9a-f]{16})(?:;|$)`))?.[1];
    await join(db, account, ref);
    await setSignedCookie(c, WAITING, account.githubId, signIn.secret, cookie(c, 30 * DAY));
    return c.redirect("/waitlist", 303);
  });

  app.post("/waitlist/sign-out", (c) => {
    deleteCookie(c, WAITING, { path: "/" });
    return c.redirect("/waitlist", 303);
  });

  async function emailPage(c: Context, person: Person, next: string, problem?: string, status: 200 | 400 | 429 | 502 = 200) {
    const row = await addressOf(db, person.githubId);
    return c.html(<EmailPage next={next} github={person.github} confirmed={row?.confirmed ?? null} pending={row?.pending ?? null} canSend={sendEmail !== undefined} problem={problem} />, status);
  }

  app.get("/email", async (c) => {
    const person = await whoIs(context, c);
    return person ? emailPage(c, person, localPath(c.req.query("next"))) : c.redirect("/waitlist", 303);
  });

  app.post("/email/accept", async (c) => {
    const person = await whoIs(context, c);
    if (!person) return c.redirect("/waitlist", 303);
    const next = localPath((await c.req.parseBody()).next);
    if (!person.github) return emailPage(c, person, next, "GitHub has no verified address for you. Type one.", 400);
    await confirm(db, person.githubId, person.github);
    return c.redirect(next, 303);
  });

  app.post("/email", async (c) => {
    const person = await whoIs(context, c);
    if (!person || !sendEmail) return c.redirect("/waitlist", 303);
    const form = await c.req.parseBody();
    const next = localPath(form.next);
    const address = z.email().max(254).safeParse(typeof form.address === "string" ? form.address.trim() : "");
    if (!address.success) return emailPage(c, person, next, "That is not an email address.", 400);
    const token = await newLink(db, person.githubId, address.data);
    if (!token) return emailPage(c, person, next, "We sent you enough links for now. Wait a minute, or until tomorrow after five links in a day.", 429);
    try {
      await sendEmail(confirmationEmail(address.data, `${signIn.baseUrl}/email/confirm?token=${token}`));
    } catch (error) {
      log("email.send_failed", { kind: "confirmation", error: unquoted(error) });
      return emailPage(c, person, next, "We could not send the email. Try again in a minute.", 502);
    }
    return c.redirect(`/email?next=${encodeURIComponent(next)}`, 303);
  });

  const expired = <Note title="This link no longer works" message="It is older than a day, or a newer one was sent." href="/email" label="Send a new link" />;

  // Opening the link changes nothing: mail servers open links too.
  app.get("/email/confirm", async (c) => {
    const token = c.req.query("token") ?? "";
    const found = await addressToConfirm(db, token);
    return found ? c.html(<ConfirmPage address={found.address} token={token} />) : c.html(expired, 410);
  });

  app.post("/email/confirm", async (c) => {
    const token = (await c.req.parseBody()).token;
    const found = typeof token === "string" ? await addressToConfirm(db, token) : undefined;
    if (!found) return c.html(expired, 410);
    await confirm(db, found.githubId, found.address);
    return c.html(<Note title="Address confirmed" message={`We will write to ${found.address}.`} href="/waitlist" label="Continue" />);
  });

  return app;
}

function operatorRoutes({ db, log, signIn, sendEmail }: ExtensionContext, operatorId: string, session: ExtensionContext["session"]): Hono<WebEnv> {
  const app = new Hono<WebEnv>();
  app.onError(errorPage(log));
  app.use("/operator/*", csrf());
  app.use("/operator", csrf());
  // Anyone else finds no page here (CLOUD-024).
  app.use("/operator/*", only);
  app.use("/operator", only);

  async function only(c: Context<WebEnv>, next: () => Promise<void>) {
    const user = (await session(c.req.raw.headers)) as { githubId?: string } | undefined;
    if (!operatorId || user?.githubId !== operatorId) return notFoundPage(c);
    await next();
  }

  const page = async (c: Context, result?: string) => c.html(<OperatorPage waiting={await queue(db)} result={result} />);
  const ids = async (c: Context) => [(await c.req.parseBody({ all: true })).id].flat().filter((id): id is string => typeof id === "string");
  const review = async (c: Context, wanted: (waiting: Awaited<ReturnType<typeof queue>>) => Awaited<ReturnType<typeof queue>>) => {
    const chosen = wanted(await queue(db));
    return chosen.length ? c.html(<ReviewPage chosen={chosen} />) : page(c, "Nobody to let in.");
  };

  app.get("/operator", (c) => page(c));
  app.post("/operator/next", async (c) => {
    const count = Number((await c.req.parseBody()).count);
    return review(c, (waiting) => (Number.isInteger(count) && count > 0 ? waiting.slice(0, count) : []));
  });
  app.post("/operator/review", async (c) => {
    const chosen = await ids(c);
    return review(c, (waiting) => waiting.filter((w) => chosen.includes(w.githubId)));
  });
  app.post("/operator/let-in", async (c) => {
    let count = 0;
    const unsent: string[] = [];
    for (const githubId of await ids(c)) {
      if (!(await letIn(db, githubId))) continue;
      count++;
      const login = (await entry(db, githubId))!.githubLogin;
      const address = (await addressOf(db, githubId))?.confirmed;
      try {
        if (!address || !sendEmail) throw new Error("no confirmed address or no email service");
        await sendEmail(letInEmail(address, `${signIn.baseUrl}/sign-in`));
      } catch (error) {
        log("email.send_failed", { kind: "let_in", error: unquoted(error) });
        unsent.push(login);
      }
    }
    return page(c, `Let in ${count}.${unsent.length ? ` No email reached ${unsent.join(", ")}: they can sign in, so tell them.` : ""}`);
  });

  return app;
}

// What Rulark Cloud adds to a Rulark: the waitlist, confirmed email addresses and the operator's page.
export function cloudExtension(operatorId: string): Extension {
  return {
    admits: isLetIn,
    refusedPath: "/waitlist",
    limitedPaths: ["/waitlist/join", "/email", "/email/accept", "/email/confirm"],
    openRoutes,
    signedInGate: (context) => async (c, next) => {
      if (c.req.path === "/sign-out") return next();
      const person = await signedInPerson(context, c.req.raw.headers);
      // CLOUD-028. The agent's way in (/mcp) is not behind this.
      if (person && !(await addressOf(context.db, person.githubId))?.confirmed) {
        const back = c.req.method === "GET" ? c.req.path + new URL(c.req.url).search : "/";
        return c.redirect(`/email?next=${encodeURIComponent(back)}`, 303);
      }
      await next();
    },
    signedInRoutes: (context) => operatorRoutes(context, operatorId, context.session),
  };
}
