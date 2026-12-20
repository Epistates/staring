import { describe, expect, test } from "bun:test";
import {
  localSearchFields,
  rankItems,
  searchTerms,
  type SearchField,
} from "../src/search";

interface TestRepo {
  remote?: { owner: string | null; repo: string | null } | null;
  name: string;
  relativePath: string;
  description: string | null;
  summary: string | null;
  keywords: string[];
  frameworks: string[];
  languages: { name: string }[];
  tags: string[];
  primaryLanguage: string | null;
}

function repo(overrides: Partial<TestRepo> = {}): TestRepo {
  return {
    name: "example",
    relativePath: "example",
    description: null,
    summary: null,
    keywords: [],
    frameworks: [],
    languages: [],
    tags: [],
    primaryLanguage: null,
    ...overrides,
  };
}

function search(repos: TestRepo[], query: string): TestRepo[] {
  return rankItems(repos, query, localSearchFields);
}

describe("rankItems", () => {
  test("matches remote owners and both names of a renamed checkout", () => {
    const match = repo({ name: "sandbox", remote: { owner: "Acme", repo: "widget" } });
    const repos = [repo({ remote: null }), match];
    for (const query of ["ACME", "acme/widget", "acme/sandbox", "acme sandbox"]) {
      expect(search(repos, query)).toEqual([match]);
    }
  });

  test("normalizes search terms consistently", () => {
    expect(searchTerms("  React\tTypeScript  ")).toEqual(["react", "typescript"]);
  });

  test("returns every item for an empty query", () => {
    const repos = [repo({ name: "alpha" }), repo({ name: "beta" })];
    expect(search(repos, "   ")).toEqual(repos);
  });

  test("matches literal text case-insensitively", () => {
    const match = repo({ name: "Staring", summary: "A GitHub Integration Helper" });
    expect(search([match], "integration")).toEqual([match]);
    expect(search([match], "STARING")).toEqual([match]);
  });

  test("rejects subsequence-only non-hits", () => {
    const nonHit = repo({ summary: "A GitHub integration helper" });
    for (const query of ["gin", "gih", "gtb"]) {
      expect(search([nonHit], query)).toEqual([]);
    }
  });

  test("requires every query token to occur literally in at least one field", () => {
    const match = repo({
      name: "desktop-client",
      frameworks: ["React"],
      primaryLanguage: "TypeScript",
    });
    const missingToken = repo({ name: "desktop-client", frameworks: ["React"] });
    expect(search([match, missingToken], "react typescript")).toEqual([match]);
  });

  test("ranks name matches ahead of description matches", () => {
    const descriptionMatch = repo({ name: "alpha", description: "react tooling" });
    const nameMatch = repo({ name: "react-tools", description: "utilities" });
    expect(search([descriptionMatch, nameMatch], "react")).toEqual([
      nameMatch,
      descriptionMatch,
    ]);
  });

  test("supports custom fields without matching scattered characters", () => {
    const items = [{ text: "abcdef" }, { text: "abc def" }];
    const fields = (item: { text: string }): SearchField[] => [
      { text: item.text, weight: 1 },
    ];
    expect(rankItems(items, "ace", fields)).toEqual([]);
    expect(rankItems(items, "abc", fields)).toEqual(items);
  });
});
