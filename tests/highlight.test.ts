import { describe, expect, test } from "bun:test";
import { bestSearchSnippet, bestSearchText, searchSnippet } from "../src/highlight";

describe("bestSearchText", () => {
  test("prefers the candidate containing the query", () => {
    const summary = "A local-first desktop application";
    const description = "Utilities for rendering React components";
    expect(bestSearchText([summary, description], "react")).toBe(description);
  });

  test("keeps the original display priority when candidates tie", () => {
    const summary = "React utilities";
    const description = "React components";
    expect(bestSearchText([summary, description], "react")).toBe(summary);
    expect(bestSearchText([summary, description], "")).toBe(summary);
  });

  test("prefers the candidate matching the most query terms", () => {
    const summary = "React utilities";
    const description = "React and TypeScript utilities";
    expect(bestSearchText([summary, description], "react typescript")).toBe(description);
  });
});

describe("bestSearchSnippet", () => {
  test("centers long matching text around the literal match", () => {
    const prefix = "a".repeat(120);
    const text = `${prefix} react ${"b".repeat(120)}`;
    const snippet = bestSearchSnippet([text], "react", 80);
    expect(snippet).toContain("react");
    expect(snippet.startsWith("…")).toBe(true);
  });

  test("uses the matching alternative for the snippet", () => {
    const summary = "A local-first desktop application";
    const description = "Utilities for rendering React components";
    expect(bestSearchSnippet([summary, description], "react")).toBe(description);
    expect(searchSnippet(description, "react")).toBe(description);
  });
});
