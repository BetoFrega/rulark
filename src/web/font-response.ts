import { fonts } from "./fonts";

// The font at this path, if any. File names carry the version, so a browser never has to ask twice.
export function fontResponse(path: string): Response | undefined {
  const font = fonts.find((f) => path === `/fonts/${f.file}`);
  if (!font) return undefined;
  const bytes = Uint8Array.from(atob(font.base64), (char) => char.charCodeAt(0));
  return new Response(bytes, { headers: { "content-type": "font/woff2", "cache-control": "public, max-age=31536000, immutable" } });
}
