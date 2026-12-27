import { describe, expect, it } from "vitest";
import { isExternalHttpUrl, sanitizeMarkdownUrl } from "../src/utils/safeUrl";

describe("sanitizeMarkdownUrl", () => {
  it("allows http, https, and mailto URLs", () => {
    expect(sanitizeMarkdownUrl("https://github.com/octocat/sample-web-app")).toBe(
      "https://github.com/octocat/sample-web-app",
    );
    expect(sanitizeMarkdownUrl("http://example.com/docs?a=1#top")).toBe(
      "http://example.com/docs?a=1#top",
    );
    expect(sanitizeMarkdownUrl("mailto:maintainer@example.com")).toBe(
      "mailto:maintainer@example.com",
    );
    expect(sanitizeMarkdownUrl("  https://example.com/trimmed  ")).toBe(
      "https://example.com/trimmed",
    );
  });

  it("allows hash fragments and safe relative paths", () => {
    expect(sanitizeMarkdownUrl("#changelog")).toBe("#changelog");
    expect(sanitizeMarkdownUrl("#")).toBe("#");
    expect(sanitizeMarkdownUrl("/repos/sample-android-app")).toBe(
      "/repos/sample-android-app",
    );
    expect(sanitizeMarkdownUrl("./docs/setup.md")).toBe("./docs/setup.md");
    expect(sanitizeMarkdownUrl("../CHANGELOG.md")).toBe("../CHANGELOG.md");
  });

  it("blocks javascript, data, vbscript, and unknown schemes", () => {
    expect(sanitizeMarkdownUrl("javascript:alert(1)")).toBe("");
    expect(sanitizeMarkdownUrl("JavaScript:alert(1)")).toBe("");
    expect(sanitizeMarkdownUrl("  javascript:void(0)")).toBe("");
    expect(sanitizeMarkdownUrl("java\tscript:alert(1)")).toBe("");
    expect(sanitizeMarkdownUrl("java\nscript:alert(1)")).toBe("");
    expect(sanitizeMarkdownUrl("data:text/html,<script>alert(1)</script>")).toBe("");
    expect(sanitizeMarkdownUrl("DATA:image/svg+xml;base64,PHN2Zz4=")).toBe("");
    expect(sanitizeMarkdownUrl("vbscript:msgbox(1)")).toBe("");
    expect(sanitizeMarkdownUrl("file:///etc/passwd")).toBe("");
    expect(sanitizeMarkdownUrl("ftp://example.com/file")).toBe("");
  });

  it("blocks protocol-relative, backslash-obfuscated, empty, and malformed URLs", () => {
    expect(sanitizeMarkdownUrl("//evil.example/payload.js")).toBe("");
    expect(sanitizeMarkdownUrl("/\\evil.example/payload.js")).toBe("");
    expect(sanitizeMarkdownUrl("\\evil.example")).toBe("");
    expect(sanitizeMarkdownUrl("")).toBe("");
    expect(sanitizeMarkdownUrl("   ")).toBe("");
    expect(sanitizeMarkdownUrl("not a url")).toBe("");
    expect(sanitizeMarkdownUrl("ht!tp://broken")).toBe("");
  });

  it("detects external http(s) URLs", () => {
    expect(isExternalHttpUrl("https://github.com/octocat")).toBe(true);
    expect(isExternalHttpUrl("http://example.com")).toBe(true);
    expect(isExternalHttpUrl("mailto:test@example.com")).toBe(false);
    expect(isExternalHttpUrl("#section")).toBe(false);
    expect(isExternalHttpUrl("/relative")).toBe(false);
  });
});
