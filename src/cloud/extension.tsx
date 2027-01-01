import { type Context, Hono } from "hono";
import { deleteCookie, getCookie, getSignedCookie, setCookie, setSignedCookie } from "hono/cookie";
import { csrf } from "hono/csrf";
import { z } from "zod";
import type { MemberLimit } from "../core/limits";
import type { Extension, ExtensionContext } from "../extension";
import { describeEmailError, describeError } from "../log";
import { errorPage, notFoundPage, type WebEnv } from "../web/routes";
import { addressOf, addressToConfirm, confirm, confirmationEmail, confirmLink, letInEmail, newLink } from "./email";
import { account } from "./account";
import { accountFor, authorizeUrl, WAITLIST_CALLBACK } from "./github";
import { ConfirmPage, EmailPage, InPage, JoinPage, LeavePage, Note, OperatorPage, ReviewPage, WaitingPage } from "./pages";
import { entry, isLetIn, join, leave, letIn, queue, type Waiting } from "./waitlist";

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

interface Person {
  githubId: string;
  // The address GitHub verified.
  github: string | null;
}

async function signedInPerson(context: ExtensionContext, headers: Headers): Promise<(Person & { id: string }) | undefined> {
  const user = (await context.session(headers)) as { id: string; githubId?: string; email: string; emailVerified: boolean } | undefined;
  return user?.githubId ? { id: user.id, githubId: user.githubId, github: user.emailVerified ? user.email : null } : undefined;
}

async function waitingPerson(context: ExtensionContext, c: Context): Promise<Person | undefined> {
  const githubId = await getSignedCookie(c, context.signIn.secret, WAITING);
  const waiting = githubId ? await entry(context.db, githubId) : undefined;
  return waiting && { githubId: waiting.githubId, github: waiting.githubEmail };
}

// The person signed in, or else the one waiting. On the way to the waiting page it is the one waiting first, because a
// browser can hold both.
async function whoIs(context: ExtensionContext, c: Context, next: string): Promise<Person | undefined> {
  const waiting = await waitingPerson(context, c);
  if (next === "/waitlist" && waiting) return waiting;
  return (await signedInPerson(context, c.req.raw.headers)) ?? waiting;
}

function openRoutes(context: ExtensionContext): Hono {
  const { db, log, signIn, sendEmail } = context;
  const app = new Hono();
  app.onError(errorPage(log));
  app.use("/waitlist/*", csrf());
  app.use("/email/*", csrf());

  app.get("/waitlist", async (c) => {
    const ref = c.req.query("ref");
    if (ref !== undefined && /^[0-9a-f]{16}$/.test(ref)) {
      // Long enough to think about it and come back to the link.
      setCookie(c, BROUGHT, ref, cookie(c, 30 * DAY));
      return c.redirect("/waitlist", 303);
    }
    const githubId = await getSignedCookie(c, signIn.secret, WAITING);
    const mine = githubId ? await entry(db, githubId) : undefined;
    if (!mine) return c.html(<JoinPage failed={c.req.query("failed") !== undefined} />);
    if (mine.letInAt) return c.html(<InPage />);
    const address = (await addressOf(db, mine.githubId))?.confirmed;
    if (!address) return c.redirect("/email?next=/waitlist", 303);
    const { points } = (await queue(db)).find((w) => w.githubId === mine.githubId)!;
    return c.html(<WaitingPage login={mine.githubLogin} points={points} address={address} link={`${signIn.baseUrl}/waitlist?ref=${mine.linkCode}`} />);
  });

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
    await join(db, account, getCookie(c, BROUGHT));
    await setSignedCookie(c, WAITING, account.githubId, signIn.secret, cookie(c, 30 * DAY));
    return c.redirect("/waitlist", 303);
  });

  app.post("/waitlist/sign-out", (c) => {
    deleteCookie(c, WAITING, { path: "/" });
    return c.redirect("/waitlist", 303);
  });

  app.get("/waitlist/leave", async (c) => {
    const person = await waitingPerson(context, c);
    return person ? c.html(<LeavePage />) : c.redirect("/waitlist", 303);
  });

  app.post("/waitlist/leave", async (c) => {
    const person = await waitingPerson(context, c);
    if (!person) return c.redirect("/waitlist", 303);
    await leave(db, person.githubId);
    // A person let in meanwhile stays, and /waitlist tells them they are in.
    if (await entry(db, person.githubId)) return c.redirect("/waitlist", 303);
    deleteCookie(c, WAITING, { path: "/" });
    deleteCookie(c, BROUGHT, { path: "/" });
    return c.html(<Note title="You left the waitlist" message="We erased your place, your points and your addresses." href="/waitlist" label="Join again" />);
  });

  // typed: an address that was refused, which stays in the field.
  async function emailPage(c: Context, person: Person, next: string, refused?: { problem: string; status: 400 | 429 | 502; typed?: string }) {
    const row = await addressOf(db, person.githubId);
    return c.html(
      <EmailPage next={next} leave={(await waitingPerson(context, c))?.githubId === person.githubId} github={person.github} confirmed={row?.confirmed ?? null} pending={refused ? null : (row?.pending ?? null)} canSend={sendEmail !== undefined} problem={refused?.problem} typed={refused?.typed} />,
      refused?.status ?? 200,
    );
  }

  app.get("/email", async (c) => {
    const next = localPath(c.req.query("next"));
    const person = await whoIs(context, c, next);
    return person ? emailPage(c, person, next) : c.redirect("/waitlist", 303);
  });

  app.post("/email/accept", async (c) => {
    const next = localPath((await c.req.parseBody()).next);
    const person = await whoIs(context, c, next);
    if (!person) return c.redirect("/waitlist", 303);
    if (!person.github) return emailPage(c, person, next, { problem: "GitHub has no verified address for you. Type one.", status: 400 });
    await confirm(db, person.githubId, person.github);
    return c.redirect(next, 303);
  });

  app.post("/email", async (c) => {
    const form = await c.req.parseBody();
    const next = localPath(form.next);
    const person = await whoIs(context, c, next);
    if (!person || !sendEmail) return c.redirect("/waitlist", 303);
    const typed = typeof form.address === "string" ? form.address.trim() : "";
    const address = z.email().max(254).safeParse(typed);
    if (!address.success) return emailPage(c, person, next, { problem: "That is not an email address.", status: 400, typed });
    const link = await newLink(db, person.githubId, address.data);
    if ("refused" in link) {
      const problem = link.refused === "day" ? "We sent you five links in the last day. Try again tomorrow." : "We sent you a link less than a minute ago. Open it, or wait a minute to ask for another.";
      return emailPage(c, person, next, { problem, status: 429, typed });
    }
    try {
      await sendEmail(confirmationEmail(address.data, `${signIn.baseUrl}/email/confirm?${new URLSearchParams({ token: link.token, next })}`));
    } catch (error) {
      log("email.send_failed", { kind: "confirmation", githubId: person.githubId, error: describeEmailError(error) });
      return emailPage(c, person, next, { problem: "We could not send the email. Try again in a minute.", status: 502, typed });
    }
    return c.redirect(`/email?next=${encodeURIComponent(next)}`, 303);
  });

  const expired = <Note title="This link no longer works" message="It is older than a day, or a newer one was sent." href="/email" label="Send a new link" />;

  // Opening the link changes nothing: mail servers open links too.
  app.get("/email/confirm", async (c) => {
    const token = c.req.query("token") ?? "";
    const found = await addressToConfirm(db, token);
    return found ? c.html(<ConfirmPage address={found.address} token={token} next={localPath(c.req.query("next"))} />) : c.html(expired, 410);
  });

  app.post("/email/confirm", async (c) => {
    const { token, next } = await c.req.parseBody();
    const found = typeof token === "string" ? await addressToConfirm(db, token) : undefined;
    if (!found || !(await confirmLink(db, token as string, found.address))) return c.html(expired, 410);
    return c.html(<Note title="Address confirmed" message={`We will write to ${found.address}.`} href={localPath(next)} label="Continue" />);
  });

  return app;
}

function operatorRoutes({ db, log, signIn, sendEmail, session }: ExtensionContext, operatorId: string): Hono<WebEnv> {
  const app = new Hono<WebEnv>();
  app.onError(errorPage(log));
  app.use("/operator/*", csrf());
  // Anyone else finds no page here (CLOUD-024).
  app.use("/operator/*", only);

  async function only(c: Context<WebEnv>, next: () => Promise<void>) {
    const user = (await session(c.req.raw.headers)) as { githubId?: string } | undefined;
    if (!operatorId || user?.githubId !== operatorId) return notFoundPage(c);
    await next();
  }

  const page = async (c: Context, result?: string) => c.html(<OperatorPage waiting={await queue(db)} result={result} />);
  const ids = async (c: Context) => [(await c.req.parseBody({ all: true })).id].flat().filter((id): id is string => typeof id === "string");
  const review = async (c: Context, wanted: (waiting: Waiting[]) => Waiting[]) => {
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
      // Read before letting in, so that nothing but the email stands between being let in and being told.
      const person = await entry(db, githubId);
      const address = (await addressOf(db, githubId))?.confirmed;
      // Without an address they are not on the waitlist yet, and nothing could tell them.
      if (!person || !address || !(await letIn(db, githubId))) continue;
      count++;
      const failed = (why: object) => {
        log("email.send_failed", { kind: "let_in", githubId, ...why });
        unsent.push(person.githubLogin);
      };
      if (!sendEmail) failed({ reason: "no email service" });
      else await sendEmail(letInEmail(address, `${signIn.baseUrl}/sign-in`)).catch((error) => failed({ error: describeEmailError(error) }));
    }
    return page(c, `Let in ${count}.${unsent.length ? ` No email reached ${unsent.join(", ")}: they can sign in, so tell them.` : ""}`);
  });

  return app;
}

// What Rulark Cloud adds to a Rulark: the waitlist, confirmed email addresses and the operator's page.
export function cloudExtension(operatorId: string, memberLimit?: MemberLimit): Extension {
  return {
    memberLimit,
    admits: isLetIn,
    refusedPath: "/waitlist",
    limitedPaths: ["/waitlist/join", "/waitlist/leave", "/email", "/email/accept", "/email/confirm"],
    account,
    openRoutes,
    signedInGate: (context) => async (c, next) => {
      // Not the consent page: an agent can still be allowed, and at a former URL /email is at another host.
      if (["/sign-out", "/consent"].includes(c.req.path)) return next();
      const person = await signedInPerson(context, c.req.raw.headers);
      // CLOUD-028. The agent's way in (/mcp) is not behind this.
      if (person && !(await context.address(person))) {
        const back = c.req.method === "GET" ? c.req.path + new URL(c.req.url).search : "/";
        return c.redirect(`/email?next=${encodeURIComponent(back)}`, 303);
      }
      await next();
    },
    signedInRoutes: (context) => operatorRoutes(context, operatorId),
  };
}
