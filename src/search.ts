export interface SearchField {
  text: string;
  weight: number;
}

export function searchTerms(query: string): string[] {
  return query
    .trim()
    .toLowerCase()
    .split(/\s+/)
    .filter(Boolean);
}

function matchScore(query: string, target: string): number {
  if (!query) return 1;
  if (!target) return 0;
  const haystack = target.toLowerCase();
  const needle = query.toLowerCase();
  const index = haystack.indexOf(needle);
  if (index < 0) return 0;
  return 120 - Math.min(index, 60) + (index === 0 ? 30 : 0);
}

export function rankItems<T>(
  items: T[],
  query: string,
  fields: (item: T) => SearchField[],
): T[] {
  const tokens = searchTerms(query);
  if (tokens.length === 0) return items;
  const scored: { item: T; score: number }[] = [];
  for (const item of items) {
    const itemFields = fields(item);
    let total = 0;
    let matched = true;
    for (const token of tokens) {
      let best = 0;
      for (const field of itemFields) {
        const score = matchScore(token, field.text);
        if (score > 0) best = Math.max(best, score * field.weight);
      }
      if (best === 0) {
        matched = false;
        break;
      }
      total += best;
    }
    if (matched) scored.push({ item, score: total });
  }
  scored.sort((left, right) => right.score - left.score);
  return scored.map(({ item }) => item);
}

interface RepoIdentity {
  name: string;
  remote?: { owner: string | null; repo: string | null } | null;
}

export function repoIdentityFields({ name, remote }: RepoIdentity): SearchField[] {
  if (!remote?.owner) return [];
  const fields = [{ text: `${remote.owner}/${name}`, weight: 4 }];
  if (remote.repo && remote.repo !== name) {
    fields.push({ text: `${remote.owner}/${remote.repo}`, weight: 4 });
  }
  return fields;
}

export function localSearchFields(repo: RepoIdentity & {
  relativePath: string;
  description: string | null;
  summary: string | null;
  keywords: string[];
  frameworks: string[];
  languages: { name: string }[];
  tags: string[];
  primaryLanguage: string | null;
  branch?: string | null;
}): SearchField[] {
  return [
    { text: repo.name, weight: 6 },
    { text: repo.relativePath, weight: 2 },
    { text: repo.description ?? "", weight: 2 },
    { text: repo.summary ?? "", weight: 1 },
    { text: repo.keywords.join(" "), weight: 3 },
    { text: repo.frameworks.join(" "), weight: 3 },
    { text: repo.languages.map((language) => language.name).join(" "), weight: 2 },
    { text: repo.tags.join(" "), weight: 4 },
    { text: repo.primaryLanguage ?? "", weight: 2 },
    ...repoIdentityFields(repo),
    { text: repo.branch ?? "", weight: 1 },
  ];
}
