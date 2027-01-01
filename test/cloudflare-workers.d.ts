// The part of the Workers runtime that src and the tests use; @cloudflare/workers-types would replace the globals of Node.
declare module "cloudflare:workers" {
  export const env: Record<string, unknown>;
  // The entrypoints of the Worker under test, called as another Worker calls them.
  export const exports: Record<string, unknown>;
  export class WorkerEntrypoint<Env = Record<string, unknown>> {
    protected readonly env: Env;
  }
  export class DurableObject<Env = Record<string, unknown>> {
    constructor(ctx: import("@cloudflare/workers-types").DurableObjectState, env: Env);
    protected readonly ctx: import("@cloudflare/workers-types").DurableObjectState;
    protected readonly env: Env;
  }
}
