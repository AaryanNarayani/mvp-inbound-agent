import { describe, expect, it } from "vitest";
import { passwordMatches, signSession, verifySession } from "@/lib/session";

describe("DB-001 session cookie", () => {
  it("round-trips a signed payload", async () => {
    const token = await signSession({ user: "frontdesk", exp: Math.floor(Date.now() / 1000) + 60 }, "secret-secret-secret");
    const payload = await verifySession(token, "secret-secret-secret");
    expect(payload?.user).toBe("frontdesk");
  });
  it("rejects tampering, wrong secret and expiry", async () => {
    const token = await signSession({ user: "frontdesk", exp: Math.floor(Date.now() / 1000) + 60 }, "secret-secret-secret");
    expect(await verifySession(token + "x", "secret-secret-secret")).toBeNull();
    expect(await verifySession(token, "other-secret-other")).toBeNull();
    const expired = await signSession({ user: "frontdesk", exp: Math.floor(Date.now() / 1000) - 1 }, "secret-secret-secret");
    expect(await verifySession(expired, "secret-secret-secret")).toBeNull();
    expect(await verifySession(undefined, "secret-secret-secret")).toBeNull();
  });
  it("passwordMatches is strict", () => {
    expect(passwordMatches("abc", "abc")).toBe(true);
    expect(passwordMatches("abc", "abd")).toBe(false);
    expect(passwordMatches("abc", undefined)).toBe(false);
  });
});
