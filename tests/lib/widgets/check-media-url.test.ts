import { describe, expect, it } from "vitest";
import { checkPublicHttpsUrl, parseYouTubeId, readVideoSource } from "@/lib/widgets/check-media-url";

const refused = (raw: unknown) => {
  const result = checkPublicHttpsUrl(raw);
  return result.ok ? null : result.error;
};

describe("checkPublicHttpsUrl", () => {
  it("accepts an https link on a public host and normalises it", () => {
    expect(checkPublicHttpsUrl("https://upload.wikimedia.org/wikipedia/commons/a/a1/Heart.jpg")).toEqual({ ok: true, url: "https://upload.wikimedia.org/wikipedia/commons/a/a1/Heart.jpg" });
    expect(checkPublicHttpsUrl("  https://Example.COM:443/x ")).toEqual({ ok: true, url: "https://example.com/x" });
  });

  it("refuses plain http, data, javascript and file URLs", () => {
    for (const raw of ["http://example.com/a.png", "data:image/png;base64,AAA", "javascript:alert(1)", "file:///etc/passwd"]) expect(refused(raw)).toContain("https://");
  });

  it("refuses IP addresses in every spelling, including IPv6", () => {
    for (const raw of ["https://192.168.1.1/x.png", "https://127.0.0.1/", "https://[::1]/", "https://0x7f000001/", "https://2130706433/", "https://0177.0.0.1/"]) {
      expect(refused(raw), raw).not.toBeNull();
    }
  });

  it("refuses local and single-label host names", () => {
    for (const raw of ["https://localhost/x", "https://printer.local/", "https://nas.lan/", "https://router.home.arpa/", "https://intranet/", "https://app.localhost/"]) expect(refused(raw), raw).toMatch(/not a public web host/);
  });

  it("refuses credentials, other ports, junk and huge input", () => {
    expect(refused("https://user:pass@example.com/")).toContain("user name");
    expect(refused("https://example.com:8443/")).toContain("port");
    expect(refused("not a url")).toContain("is not a URL");
    expect(refused("")).toContain("needs a URL");
    expect(refused(42)).toContain("needs a URL");
    expect(refused(`https://example.com/${"a".repeat(2000)}`)).toContain("2000");
  });
});

describe("parseYouTubeId", () => {
  it("reads every common link form and a bare id", () => {
    for (const raw of [
      "https://www.youtube.com/watch?v=dQw4w9WgXcQ&t=10s", "https://youtu.be/dQw4w9WgXcQ?si=abc", "https://www.youtube.com/embed/dQw4w9WgXcQ",
      "https://youtube.com/shorts/dQw4w9WgXcQ", "https://m.youtube.com/watch?v=dQw4w9WgXcQ", "https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ", "dQw4w9WgXcQ",
    ]) expect(parseYouTubeId(raw), raw).toBe("dQw4w9WgXcQ");
  });

  it("returns null for other sites, bad ids and lookalike hosts", () => {
    for (const raw of ["https://vimeo.com/123", "https://www.youtube.com/watch?v=short", "https://youtube.com.evil.example/watch?v=dQw4w9WgXcQ", "not a link"]) expect(parseYouTubeId(raw), raw).toBeNull();
  });
});

describe("readVideoSource", () => {
  it("takes YouTube links and direct video files, and refuses other pages", () => {
    expect(readVideoSource("https://youtu.be/dQw4w9WgXcQ")).toEqual({ ok: true, source: { kind: "youtube", id: "dQw4w9WgXcQ" } });
    expect(readVideoSource("https://upload.wikimedia.org/a/b/Heart.webm")).toEqual({ ok: true, source: { kind: "file", url: "https://upload.wikimedia.org/a/b/Heart.webm" } });
    const page = readVideoSource("https://example.com/watch/123");
    expect(!page.ok && page.error).toContain("YouTube link or a direct");
    expect(readVideoSource("http://example.com/a.mp4").ok).toBe(false);
  });
});
