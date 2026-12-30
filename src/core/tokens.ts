// Random tokens for links, and what the database keeps of them.

// Hexadecimal, because Cloudflare's logs hide a long hexadecimal value in an address (OBSERVABILITY.md §4).
export function newToken(bytes = 32): string {
  return [...crypto.getRandomValues(new Uint8Array(bytes))].map((b) => b.toString(16).padStart(2, "0")).join("");
}

export async function hashOf(token: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(token));
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
}
