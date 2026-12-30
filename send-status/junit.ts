// Reads the JUnit XML that most test tools write. There is no schema for it, so what counts here is what reports of
// Jest, Vitest, pytest, gotestsum, RSpec and Surefire hold (test/fixtures/junit). It reads only tags and attributes and
// refuses a document type, so a report cannot declare an entity or name a file or an address.

export interface Element {
  tag: string;
  attributes: Record<string, string>;
  children: Element[];
}

const TAG = /<(\/?)([^\s/<>=]+)((?:\s+[^\s/<>=]+\s*=\s*(?:"[^"]*"|'[^']*'))*)\s*(\/?)>/y;
const ATTRIBUTE = /([^\s/<>=]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g;
const NAMED_ENTITIES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'" };

const decode = (value: string) =>
  value.replace(/&(?:(amp|lt|gt|quot|apos)|#(\d{1,7})|#x([\da-f]{1,6}));/gi, (whole, name?: string, decimal?: string, hex?: string) => {
    if (name) return NAMED_ENTITIES[name] ?? whole;
    const code = decimal ? Number(decimal) : parseInt(hex!, 16);
    return code <= 0x10ffff ? String.fromCodePoint(code) : whole;
  });

// The root element, and whether the file is whole: one that was cut short leaves elements open.
export function parseXml(xml: string, path: string): { root: Element | undefined; whole: boolean } {
  const document: Element = { tag: "", attributes: {}, children: [] };
  const open = [document];
  const cut = () => ({ root: document.children[0], whole: false });
  for (let at = xml.indexOf("<"); at !== -1; at = xml.indexOf("<", at)) {
    const skipped = [["<!--", "-->"], ["<![CDATA[", "]]>"], ["<?", "?>"]].find(([start]) => xml.startsWith(start!, at));
    if (skipped) {
      const end = xml.indexOf(skipped[1]!, at + skipped[0]!.length);
      if (end === -1) return cut();
      at = end + skipped[1]!.length;
      continue;
    }
    if (xml.startsWith("<!", at)) throw new Error(`${path} has a document type, which a JUnit XML report does not need`);
    TAG.lastIndex = at;
    const match = TAG.exec(xml);
    if (!match) return cut();
    const [whole, closing, tag, attributes, selfClosing] = match;
    at += whole.length;
    if (closing) {
      if (open.length === 1 || open.pop()!.tag !== tag) return cut();
      continue;
    }
    const element: Element = { tag: tag!, attributes: Object.fromEntries([...attributes!.matchAll(ATTRIBUTE)].map(([, name, double, single]) => [name!, decode(double ?? single!)])), children: [] };
    open.at(-1)!.children.push(element);
    if (!selfClosing) open.push(element);
  }
  return { root: document.children[0], whole: open.length === 1 && document.children.length === 1 };
}

const NOT_PASSED = new Set(["failure", "error", "skipped", "rerunFailure", "rerunError"]);

export function junitOutcomes(xml: string, path: string): { complete: boolean; tests: { name: string; passed: boolean }[] } {
  const { root, whole } = parseXml(xml, path);
  if (root?.tag !== "testsuites" && root?.tag !== "testsuite") throw new Error(`${path} is not a JUnit XML report`);
  let complete = whole;
  const tests: { name: string; passed: boolean }[] = [];
  const visit = (suite: Element) => {
    const cases = suite.children.filter((child) => child.tag === "testcase");
    const nested = suite.children.filter((child) => child.tag === "testsuite");
    // RSpec reports a file that did not load as an error of the suite, with no test.
    if (Number(suite.attributes.errors) > 0 && cases.length === 0 && nested.length === 0) complete = false;
    for (const { attributes, children } of cases) {
      const { name = "", classname } = attributes;
      const passed = !children.some((child) => NOT_PASSED.has(child.tag));
      const broke = children.some((child) => child.tag === "failure" || child.tag === "error");
      // What did not load or set up: pytest and gotestsum give it no class, Surefire no name, jest-junit says so in the
      // class, and Vitest names it after the file, as its suite.
      if (broke && (classname === "" || name === "" || classname === "Test suite failed to run" || (name === classname && name === suite.attributes.name))) complete = false;
      // Surefire puts the display name of a class in classname, so a Rule there covers its tests.
      tests.push({ name: !classname || name.startsWith(classname) ? name : `${classname} ${name}`, passed });
    }
    nested.forEach(visit);
  };
  visit(root);
  return { complete, tests };
}
