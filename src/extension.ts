import type { Hono, MiddlewareHandler } from "hono";
import type { SignInConfig } from "./auth";
import type { InstanceData } from "./core/account";
import type { MemberLimit } from "./core/limits";
import type { Db } from "./db/client";
import type { Log } from "./log";
import type { SendEmail } from "./web/invite-email";
import type { WebEnv } from "./web/routes";

export interface ExtensionContext {
  db: Db;
  log: Log;
  signIn: SignInConfig;
  sendEmail?: SendEmail;
  // The user of the request's session, when it has one.
  session(headers: Headers): Promise<object | undefined>;
}

// What one instance adds to a Rulark that requires sign-in. The Worker entry passes it in, so the code of an instance
// stays out of every other one (ADR 0008).
export interface Extension {
  // Whether this instance lets in a GitHub account that is not on the allowlist.
  admits(db: Db, githubId: string): Promise<boolean>;
  // Where a refused account can go next.
  refusedPath?: string;
  // The limit of members that this instance sets on a space. Without it, a space takes any number.
  memberLimit?: MemberLimit;
  // Paths anyone can call that write, so they get the rate limit of the open routes.
  limitedPaths: string[];
  // What this instance keeps about a person, for their download and the deletion of their account.
  account: InstanceData;
  openRoutes(context: ExtensionContext): Hono;
  // Why this GitHub account's agents may do nothing right now, when they may not. It is told to the agent as the answer
  // of a tool, so the agent stays authorized and works again once the reason is gone.
  agentRefusal?(context: ExtensionContext, githubId: string): Promise<string | undefined>;
  // Runs for every page behind sign-in, before it.
  signedInGate(context: ExtensionContext): MiddlewareHandler<WebEnv>;
  signedInRoutes(context: ExtensionContext): Hono<WebEnv>;
}
