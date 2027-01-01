import type { Hono, MiddlewareHandler } from "hono";
import type { GitHubSignIn } from "./auth";
import type { InstanceData } from "./core/account";
import type { MemberLimit } from "./core/limits";
import type { Db } from "./db/client";
import type { Log } from "./log";
import type { SendEmail } from "./web/invite-email";
import type { WebEnv } from "./web/routes";

export interface ExtensionContext {
  db: Db;
  log: Log;
  signIn: GitHubSignIn;
  sendEmail?: SendEmail;
  // The address that the instance confirmed of this person, as its account data has it.
  address(person: { id: string; githubId: string }): Promise<string | undefined>;
  // The user of the request's session, when it has one.
  session(headers: Headers): Promise<{ id: string } | undefined>;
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
  // Runs for every page behind sign-in, before it.
  signedInGate(context: ExtensionContext): MiddlewareHandler<WebEnv>;
  signedInRoutes(context: ExtensionContext): Hono<WebEnv>;
}
