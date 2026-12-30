import { describe, expect, it } from "vitest";
import { cloudMemberLimit } from "../src/cloud/member-limit";

describe("the limit of members on Rulark Cloud", () => {
  const ignored: string[] = [];
  const limit = (setting?: string) => cloudMemberLimit(setting, (entry) => void ignored.push(entry));

  it("is 3, unless the space has its own or none (CLOUD-014, CLOUD-035)", () => {
    expect(limit()(7)).toBe(3);
    const own = limit(" 1:10, 2:none ");
    expect([own(1), own(2), own(7)]).toEqual([10, null, 3]);
    expect(ignored).toEqual([]);
  });

  it("stays 3 for an entry that cannot be read, which is reported", () => {
    const own = limit("1=10,2:ten,3:0,4:5");
    expect([own(1), own(2), own(3), own(4)]).toEqual([3, 3, 3, 5]);
    expect(ignored).toEqual(["1=10", "2:ten", "3:0"]);
  });
});
