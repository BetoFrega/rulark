import { expect, test } from "vitest";
import { SpaceFrozen } from "../src/core/frozen";
import { InvalidProduct } from "../src/core/products";
import { asRefusal, errorOf, refusalClasses } from "../src/core/refusals";

// @ts-expect-error Vite reads this, and the types of the repository are those of Node.
const sources = import.meta.glob("../src/core/**/*.ts", { query: "?raw", import: "default", eager: true }) as Record<string, string>;

test("every error class of the core travels as a refusal", () => {
  const classes = Object.values(sources).flatMap((source) => [...source.matchAll(/^export class (\w+) extends \w+/gm)].map((match) => match[1]!));
  expect(classes.sort()).toEqual(Object.keys(refusalClasses).sort());
});

test("a refusal gives back the same class and details, and a fault is not one", () => {
  const refused = errorOf(structuredClone(asRefusal(new SpaceFrozen(new Date(0)))!));
  expect(refused).toBeInstanceOf(SpaceFrozen);
  expect(refused).toMatchObject({ ...new SpaceFrozen(new Date(0)) });
  expect(asRefusal(new Error("broken"))).toBeUndefined();
  expect(refused).not.toBeInstanceOf(InvalidProduct);
});
