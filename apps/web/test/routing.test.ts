import { describe, expect, it } from "vitest";
import { getPathForView, parseViewFromPathname } from "../src/utils/routing";

describe("routing utilities", () => {
  it("parses view keys from pathnames", () => {
    expect(parseViewFromPathname("/")).toBe("queue");
    expect(parseViewFromPathname("")).toBe("queue");
    expect(parseViewFromPathname("/releases")).toBe("releases");
    expect(parseViewFromPathname("/releases/")).toBe("releases");
    expect(parseViewFromPathname("/RELEASES")).toBe("releases");
    expect(parseViewFromPathname("/portfolio")).toBe("portfolio");
    expect(parseViewFromPathname("/repos")).toBe("portfolio");
    expect(parseViewFromPathname("/groups")).toBe("groups");
    expect(parseViewFromPathname("/unknown")).toBe("queue");
    expect(parseViewFromPathname("/releases/extra")).toBe("queue");
  });

  it("maps active views back to canonical paths", () => {
    expect(getPathForView("queue")).toBe("/");
    expect(getPathForView("releases")).toBe("/releases");
    expect(getPathForView("portfolio")).toBe("/portfolio");
    expect(getPathForView("groups")).toBe("/groups");
  });
});
