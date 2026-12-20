import type { ReactNode } from "react";
import { searchTerms } from "./search";

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

export function searchTokens(query: string): string[] {
  return searchTerms(query).sort((left, right) => right.length - left.length);
}

export function highlightText(text: string, query: string): ReactNode {
  const tokens = searchTokens(query);
  if (tokens.length === 0 || !text) return text;
  const pattern = new RegExp(`(${tokens.map(escapeRegExp).join("|")})`, "gi");
  const nodes: ReactNode[] = [];
  let cursor = 0;
  let match: RegExpExecArray | null;
  let key = 0;
  while ((match = pattern.exec(text)) !== null) {
    if (match.index > cursor) nodes.push(text.slice(cursor, match.index));
    nodes.push(
      <mark className="search-highlight" key={`${match.index}-${key}`}>
        {match[0]}
      </mark>,
    );
    cursor = match.index + match[0].length;
    key += 1;
  }
  if (cursor === 0) return text;
  if (cursor < text.length) nodes.push(text.slice(cursor));
  return nodes;
}

export function RepoName({ owner, name, query }: {
  owner?: string | null;
  name: string;
  query: string;
}) {
  if (!owner) return highlightText(name, query);
  const fullName = `${owner}/${name}`;
  if (searchTerms(query).some((term) => term.includes("/") && fullName.toLowerCase().includes(term))) {
    return highlightText(fullName, query);
  }
  return (
    <>
      <span className="repo-owner" title={owner}>{highlightText(owner, query)}/</span>
      {highlightText(name, query)}
    </>
  );
}

export function searchSnippet(text: string, query: string, length = 150): string {
  if (text.length <= length) return text;
  const tokens = searchTokens(query);
  const lower = text.toLowerCase();
  const matchIndex = tokens.reduce((best, token) => {
    const index = lower.indexOf(token.toLowerCase());
    if (index < 0) return best;
    return best < 0 ? index : Math.min(best, index);
  }, -1);
  if (matchIndex < 0 || matchIndex < length - 30) {
    return `${text.slice(0, length - 1).trimEnd()}…`;
  }
  const start = Math.max(0, matchIndex - 42);
  const end = Math.min(text.length, start + length - 1);
  const adjustedStart = Math.max(0, end - (length - 1));
  return `${adjustedStart > 0 ? "…" : ""}${text
    .slice(adjustedStart, end)
    .trim()}${end < text.length ? "…" : ""}`;
}

export function bestSearchText(
  texts: (string | null | undefined)[],
  query: string,
): string {
  const candidates = texts.filter((text): text is string => Boolean(text));
  if (candidates.length === 0) return "";
  const tokens = searchTokens(query);
  if (tokens.length === 0) return candidates[0];

  let best = candidates[0];
  let bestMatches = -1;
  for (const candidate of candidates) {
    const lower = candidate.toLowerCase();
    const matches = tokens.filter((token) => lower.includes(token)).length;
    if (matches > bestMatches) {
      best = candidate;
      bestMatches = matches;
    }
  }
  return best;
}

export function bestSearchSnippet(
  texts: (string | null | undefined)[],
  query: string,
  length = 150,
): string {
  return searchSnippet(bestSearchText(texts, query), query, length);
}
