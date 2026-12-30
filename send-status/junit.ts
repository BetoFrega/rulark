// Reads the JUnit XML that most test tools write. There is no schema for it, so what counts here is what reports of
// Jest, Vitest, pytest, gotestsum, RSpec and Surefire hold (test/fixtures/junit). It reads only tags and attributes and
// refuses a document type, so a report cannot declare an entity or name a file or an address.

interface Element {
  tag: string;
  attributes: Record<string, string>;
  children: Element[];
  // The text directly inside it, CDATA included.
  text: string;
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
function parseXml(xml: string, path: string): { root: Element | undefined; whole: boolean } {
  const document: Element = { tag: "", attributes: {}, children: [], text: "" };
  const open = [document];
  const cut = () => ({ root: document.children[0], whole: false });
  let read = 0;
  for (let at = xml.indexOf("<"); at !== -1; at = xml.indexOf("<", at)) {
    open.at(-1)!.text += decode(xml.slice(read, at));
    const skipped = [["<!--", "-->"], ["<![CDATA[", "]]>"], ["<?", "?>"]].find(([start]) => xml.startsWith(start!, at));
    if (skipped) {
      const end = xml.indexOf(skipped[1]!, at + skipped[0]!.length);
      if (end === -1) return cut();
      if (skipped[0] === "<![CDATA[") open.at(-1)!.text += xml.slice(at + skipped[0].length, end);
      at = read = end + skipped[1]!.length;
      continue;
    }
    if (xml.startsWith("<!", at)) throw new Error(`${path} has a document type, which a JUnit XML report does not need`);
    TAG.lastIndex = at;
    const match = TAG.exec(xml);
    if (!match) return cut();
    const [whole, closing, tag, attributes, selfClosing] = match;
    at = read = at + whole.length;
    if (closing) {
      if (open.length === 1 || open.pop()!.tag !== tag) return cut();
      continue;
    }
    const element: Element = { tag: tag!, attributes: Object.fromEntries([...attributes!.matchAll(ATTRIBUTE)].map(([, name, double, single]) => [name!, decode(double ?? single!)])), children: [], text: "" };
    open.at(-1)!.children.push(element);
    if (!selfClosing) open.push(element);
  }
  return { root: document.children[0], whole: open.length === 1 && document.children.length === 1 };
}

const NOT_PASSED = new Set(["failure", "error", "skipped", "rerunFailure", "rerunError"]);

export function junitOutcomes(xml: string, path: string): { complete: boolean; tests: { name: string; passed: boolean }[] } {
  const { root, whole } = parseXml(xml, path);
  if (root?.tag !== "testsuites" && root?.tag !== "testsuite") throw new Error(`${path} is not a JUnit XML report`);
  // jest-junit writes a test.todo as passed, and by default leaves out a file that did not load.
  if (root.attributes.name === "jest tests") throw new Error(`${path} was written by jest-junit, which shows tests that never ran as passed: send the report of jest --json instead`);
  let complete = whole;
  const tests: { name: string; passed: boolean }[] = [];
  const visit = (suite: Element) => {
    const cases = suite.children.filter((child) => child.tag === "testcase");
    const nested = suite.children.filter((child) => child.tag === "testsuite");
    // RSpec reports a file that did not load as an error of the suite, with no test.
    if (Number(suite.attributes.errors) > 0 && cases.length === 0 && nested.length === 0) complete = false;
    // A panic or an exit stops a Go package, and gotestsum only shows it in the text of a failure.
    const go = suite.children.some((child) => child.tag === "properties" && child.children.some((property) => property.attributes.name === "go.version"));
    for (const { attributes, children } of cases) {
      const { name, classname } = attributes;
      const passed = !children.some((child) => NOT_PASSED.has(child.tag));
      const broke = children.some((child) => child.tag === "failure" || child.tag === "error");
      // What did not load or set up: pytest and gotestsum give it no class, Surefire an empty name, and Vitest names it
      // after the file, as its suite.
      if (broke && (classname === "" || name === "" || (name === classname && name === suite.attributes.name))) complete = false;
      if (go && children.some((child) => child.tag === "failure" && /^(panic: |fatal error: |exit status \d)/m.test(child.text))) complete = false;
      // pytest writes a testcase with no name when the run is exited or interrupted.
      if (name === undefined) {
        complete = false;
        continue;
      }
      // Surefire puts the display name of a class in classname, so a Rule there covers its tests.
      tests.push({ name: !classname || name.startsWith(classname) ? name : `${classname} ${name}`, passed });
    }
    nested.forEach(visit);
  };
  visit(root);
  return { complete, tests };
}
