import { describe, expect, it } from "vitest";
import { parseFleet, publicAgent } from "@/lib/fleet";

describe("DB-010 fleet loader", () => {
  it("accepts a valid fleet and strips trailing slashes", () => {
    const fleet = parseFleet(JSON.stringify([{ id: "a-1", name: "A", baseUrl: "http://localhost:4101/", token: "t" }]));
    expect(fleet[0].baseUrl).toBe("http://localhost:4101");
  });
  it("names the invalid entry", () => {
    expect(() => parseFleet(JSON.stringify([{ id: "Bad Id", name: "", baseUrl: "nope", token: "" }]))).toThrow(/0\.id|0\.name|0\.baseUrl|0\.token/);
  });
  it("rejects duplicates, empty fleets and non-JSON", () => {
    expect(() => parseFleet(JSON.stringify([{ id: "a", name: "A", baseUrl: "http://x", token: "t" }, { id: "a", name: "B", baseUrl: "http://y", token: "t" }]))).toThrow(/duplicate/);
    expect(() => parseFleet("[]")).toThrow(/at least one/);
    expect(() => parseFleet("{nope")).toThrow(/not valid JSON/);
  });
  it("publicAgent never exposes the token", () => {
    const p = publicAgent({ id: "a", name: "A", baseUrl: "http://x", token: "secret" });
    expect(JSON.stringify(p)).not.toContain("secret");
  });
});
