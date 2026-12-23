import { describe, expect, it } from "vitest";
import { exampleDiff } from "../src/web/example-diff";

const five = "Given a refund of 5, when it is sent, then it is accepted";
const eleven = "Given a refund of 11, when it is sent, then it is refused";
const twelve = "Given a refund of 12, when it is sent, then it is refused";

describe("what changed between two lists of examples", () => {
  it("pairs a reworded example with the closest one", () => {
    expect(exampleDiff([five, eleven], [twelve])).toEqual({ removed: [five], items: [{ from: eleven, to: twelve }], reordered: false });
  });

  it("says the order changed when a reworded example also moved", () => {
    expect(exampleDiff(["Other", eleven], [twelve, "Other"])).toMatchObject({ removed: [], reordered: true });
    expect(exampleDiff(["Other", eleven], ["Other", twelve])).toMatchObject({ removed: [], reordered: false });
  });

  it("shows a second copy as added, not as another rewording", () => {
    expect(exampleDiff([eleven], [twelve, twelve]).items).toEqual([{ from: eleven, to: twelve }, { from: null, to: twelve }]);
    expect(exampleDiff(["Same"], ["Same", "Same"]).items).toEqual([{ from: "Same", to: "Same" }, { from: null, to: "Same" }]);
  });
});
