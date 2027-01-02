// Node has no Durable Objects.
export const personLimits = undefined;

export function databaseUrl(): string {
  return process.env.TEST_DATABASE_URL ?? "postgres://postgres:postgres@127.0.0.1:5432/rulark_test_node";
}

export function clientConfig(): import("pg").ClientConfig {
  return { connectionString: databaseUrl() };
}
