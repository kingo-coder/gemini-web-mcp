import { describe, expect, it } from "vitest";
import {
  buildTargetUrl,
  extractChatIdFromUrl,
  extractProjectIdFromUrl,
  parseGeminiTarget,
  targetLockKey,
} from "../src/index.js";

describe("parseGeminiTarget", () => {
  it("parses standalone and project chat URLs (/app/<id>)", () => {
    const t = parseGeminiTarget("https://gemini.google.com/app/f54206f01ed90cd4");
    expect(t).toEqual({ kind: "chat", chatId: "f54206f01ed90cd4" });
    expect(buildTargetUrl(t)).toBe("https://gemini.google.com/app/f54206f01ed90cd4");
    expect(targetLockKey(t)).toBe("u0:chat:f54206f01ed90cd4");
  });

  it("parses raw chat IDs", () => {
    const t = parseGeminiTarget("99891998f8f123b2", { accountIndex: 2 });
    expect(t).toEqual({ kind: "chat", chatId: "99891998f8f123b2", accountIndex: 2 });
    expect(buildTargetUrl(t)).toBe("https://gemini.google.com/u/2/app/99891998f8f123b2");
  });

  it("parses Gemini Project / Notebook URLs (/notebook/<uuid>)", () => {
    const url = "https://gemini.google.com/notebook/706377f9-ec81-4cc3-acc0-c00901a255e6";
    const t = parseGeminiTarget(url);
    expect(t).toEqual({
      kind: "project",
      routePrefix: "notebook",
      projectId: "706377f9-ec81-4cc3-acc0-c00901a255e6",
    });
    expect(buildTargetUrl(t)).toBe(url);
    expect(extractProjectIdFromUrl(url)).toBe("706377f9-ec81-4cc3-acc0-c00901a255e6");
  });

  it("parses /project/<id> and /projects/<id>/<chatId> variants", () => {
    const p = parseGeminiTarget("https://gemini.google.com/project/proj-abc-123");
    expect(p).toEqual({ kind: "project", routePrefix: "project", projectId: "proj-abc-123" });

    const pc = parseGeminiTarget("https://gemini.google.com/projects/proj-abc-123/chat999");
    expect(pc).toEqual({
      kind: "project_chat",
      routePrefix: "projects",
      projectId: "proj-abc-123",
      chatId: "chat999",
    });
    expect(extractChatIdFromUrl("https://gemini.google.com/projects/proj-abc-123/chat999")).toBe(
      "chat999",
    );
  });

  it("preserves /u/<N>/ multi-account routing and handles new_chat", () => {
    const t = parseGeminiTarget("https://gemini.google.com/u/1/app");
    expect(t).toEqual({ kind: "new_chat", accountIndex: 1 });
    expect(buildTargetUrl(t)).toBe("https://gemini.google.com/u/1/app");
  });

  it("passes through unrecognized Gemini URLs safely as custom_url", () => {
    const url = "https://gemini.google.com/notebooks/view";
    const t = parseGeminiTarget(url);
    expect(t).toEqual({ kind: "custom_url", url });
    expect(buildTargetUrl(t)).toBe(url);
  });

  it("rejects non-Gemini origins and insecure schemes", () => {
    expect(() => parseGeminiTarget("https://evil.example.com/app/123456")).toThrow(/Unsupported host/);
    expect(() => parseGeminiTarget("http://gemini.google.com/app/123456")).toThrow(/Unsupported host/);
    expect(() => parseGeminiTarget("")).toThrow(/empty/);
  });
});
