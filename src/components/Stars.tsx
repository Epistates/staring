import { memo, useEffect, useMemo, useRef, useState } from "react";
import {
  Archive,
  CircleDot,
  Download,
  ExternalLink,
  GitFork,
  Github,
  HardDrive,
  KeyRound,
  RefreshCw,
  Scale,
  Search,
  Star,
} from "lucide-react";
import { formatCount, formatNumber, isoTimeAgo, languageColor } from "../format";
import { highlightText } from "../highlight";
import { withoutLeadingTitle, type MarkdownContext } from "../markdown";
import type { GitHubRepo, RepoSummary } from "../types";
import { ReadmeView } from "./ReadmeView";
import { Badge, Button, EmptyState, IconButton, Kbd, LanguageDot, MenuButton, Spinner, cx } from "./ui";

export type StarFilter = "all" | "local" | "remote";
export type StarSort = "starred" | "stars" | "pushed" | "name";

const FILTER_LABELS: Record<StarFilter, string> = {
  all: "All stars",
  local: "Cloned",
  remote: "Not cloned",
};

const SORT_LABELS: Record<StarSort, string> = {
  starred: "Recently starred",
  stars: "Most stars",
  pushed: "Recently pushed",
  name: "Name",
};

const StarRow = memo(function StarRow({
  repo,
  selected,
  local,
  query,
  onSelect,
}: {
  repo: GitHubRepo;
  selected: boolean;
  local: boolean;
  query: string;
  onSelect: (fullName: string) => void;
}) {
  return (
    <button
      type="button"
      role="option"
      className={cx("repo-row", "star-row", selected && "selected")}
      onClick={() => onSelect(repo.fullName)}
      aria-selected={selected}
      data-id={repo.fullName}
    >
      <span className="repo-row-top">
        <span className="repo-name">
          <span className="star-owner">{highlightText(repo.owner, query)}/</span>
          {highlightText(repo.name, query)}
        </span>
        <span className="status-icons">
          {local && (
            <span className="status-icon tone-accent" title="In your library">
              <HardDrive size={11} strokeWidth={2} />
            </span>
          )}
          {repo.archived && (
            <span className="status-icon tone-muted" title="Archived">
              <Archive size={11} strokeWidth={2} />
            </span>
          )}
        </span>
      </span>
      {repo.description ? (
        <span className="repo-summary">{highlightText(repo.description, query)}</span>
      ) : (
        <span className="repo-summary empty">No description</span>
      )}
      <span className="repo-meta">
        {repo.language && (
          <span className="meta">
            <LanguageDot color={languageColor(repo.language)} />
            {repo.language}
          </span>
        )}
        <span className="meta">
          <Star size={11} strokeWidth={2} />
          {formatCount(repo.stargazersCount)}
        </span>
        {repo.pushedAt && <span className="meta">pushed {isoTimeAgo(repo.pushedAt)}</span>}
      </span>
    </button>
  );
});

export function StarList({
  stars,
  loading,
  error,
  hasToken,
  selected,
  query,
  onQuery,
  onSelect,
  filter,
  onFilter,
  sort,
  onSort,
  localNames,
  onRefresh,
  onOpenSettings,
  searchRef,
}: {
  stars: GitHubRepo[];
  loading: boolean;
  error: string | null;
  hasToken: boolean;
  selected: string | null;
  query: string;
  onQuery: (query: string) => void;
  onSelect: (fullName: string) => void;
  filter: StarFilter;
  onFilter: (filter: StarFilter) => void;
  sort: StarSort;
  onSort: (sort: StarSort) => void;
  localNames: Set<string>;
  onRefresh: () => void;
  onOpenSettings: () => void;
  searchRef: React.RefObject<HTMLInputElement | null>;
}) {
  const listRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!selected) return;
    listRef.current
      ?.querySelector<HTMLElement>(`[data-id="${CSS.escape(selected)}"]`)
      ?.scrollIntoView({ block: "nearest" });
  }, [selected]);

  return (
    <section className="list-pane">
      <header className="pane-header list-header" data-tauri-drag-region>
        <div className="list-title" data-tauri-drag-region>
          <h1 data-tauri-drag-region>Stars</h1>
          <span className="list-count" data-tauri-drag-region>
            {formatCount(stars.length)}
          </span>
        </div>
        <div className="list-header-actions">
          <IconButton icon={RefreshCw} label="Refresh stars" onClick={onRefresh} disabled={loading || !hasToken} size={14} />
        </div>
      </header>
      <div className="list-toolbar">
        <label className="search-field">
          <Search size={14} strokeWidth={2} />
          <input
            ref={searchRef}
            value={query}
            onChange={(event) => onQuery(event.currentTarget.value)}
            placeholder="Filter stars"
            spellCheck={false}
            aria-label="Filter stars"
          />
          {loading && stars.length > 0 && <Spinner size={12} />}
          {!query && <Kbd>/</Kbd>}
        </label>
        <MenuButton
          title="Show and sort"
          label={FILTER_LABELS[filter]}
          entries={[
            { heading: "Show" },
            ...(Object.keys(FILTER_LABELS) as StarFilter[]).map((value) => ({
              id: `filter-${value}`,
              label: FILTER_LABELS[value],
              checked: filter === value,
              onSelect: () => onFilter(value),
            })),
            "separator",
            { heading: "Sort by" },
            ...(Object.keys(SORT_LABELS) as StarSort[]).map((value) => ({
              id: value,
              label: SORT_LABELS[value],
              checked: sort === value,
              onSelect: () => onSort(value),
            })),
          ]}
        />
      </div>
      <div className="repo-list" role="listbox" aria-label="Stars" ref={listRef}>
        {!hasToken ? (
          <EmptyState
            icon={KeyRound}
            compact
            title="Connect GitHub"
            description="Add a personal access token to browse your starred repositories and see which ones you already have."
            action={<Button onClick={onOpenSettings}>Open Settings</Button>}
          />
        ) : error && stars.length === 0 ? (
          <EmptyState icon={Github} compact title="Could not load stars" description={error} action={<Button onClick={onRefresh}>Try again</Button>} />
        ) : loading && stars.length === 0 ? (
          <div className="list-loading">
            <Spinner size={16} />
          </div>
        ) : stars.length === 0 ? (
          <EmptyState icon={Star} compact title={query ? "No matching stars" : "No stars here"} />
        ) : (
          stars.map((repo) => (
            <StarRow
              key={repo.fullName}
              repo={repo}
              selected={repo.fullName === selected}
              local={localNames.has(repo.fullName.toLowerCase())}
              query={query}
              onSelect={onSelect}
            />
          ))
        )}
      </div>
    </section>
  );
}

export function StarDetail({
  repo,
  readme,
  loading,
  localCopy,
  onOpenUrl,
  onClone,
  onShowLocal,
  onRefresh,
}: {
  repo: GitHubRepo | null;
  readme: string | null;
  loading: boolean;
  localCopy: RepoSummary | null;
  onOpenUrl: (url: string) => void;
  onClone: (repo: GitHubRepo) => void;
  onShowLocal: (repo: RepoSummary) => void;
  onRefresh: () => void;
}) {
  const context = useMemo<MarkdownContext | undefined>(
    () => (repo ? { kind: "remote", fullName: repo.fullName, branch: repo.defaultBranch || "HEAD" } : undefined),
    [repo],
  );
  const [refreshing, setRefreshing] = useState(false);

  if (!repo) {
    return (
      <main className="detail-pane">
        <div className="pane-header" data-tauri-drag-region />
        <EmptyState icon={Star} title="Select a starred repository" description="Read its README, see whether you have it locally, and clone it into your library." />
      </main>
    );
  }

  return (
    <main className="detail-pane">
      <header className="detail-header" data-tauri-drag-region>
        <div className="detail-title-row" data-tauri-drag-region>
          <div className="detail-title" data-tauri-drag-region>
            <span className="detail-eyebrow">{repo.owner}</span>
            <h1>{repo.name}</h1>
          </div>
          <div className="detail-actions">
            {localCopy ? (
              <Button variant="primary" icon={HardDrive} onClick={() => onShowLocal(localCopy)}>
                Show local copy
              </Button>
            ) : (
              <Button variant="primary" icon={Download} onClick={() => onClone(repo)}>
                Clone…
              </Button>
            )}
            <IconButton icon={ExternalLink} label="Open on GitHub" onClick={() => onOpenUrl(repo.htmlUrl)} />
            <IconButton
              icon={RefreshCw}
              label="Refresh from GitHub"
              onClick={() => {
                setRefreshing(true);
                Promise.resolve(onRefresh()).finally(() => setRefreshing(false));
              }}
              disabled={refreshing}
            />
          </div>
        </div>
        {repo.description && <p className="detail-description">{repo.description}</p>}
        <div className="status-strip">
          <span className="strip-item">
            <Star size={13} strokeWidth={1.75} /> {formatNumber(repo.stargazersCount)}
          </span>
          <span className="strip-item">
            <GitFork size={13} strokeWidth={1.75} /> {formatNumber(repo.forksCount)}
          </span>
          <span className="strip-item">
            <CircleDot size={13} strokeWidth={1.75} /> {formatNumber(repo.openIssuesCount)} open
          </span>
          {repo.license && (
            <span className="strip-item">
              <Scale size={13} strokeWidth={1.75} /> {repo.license}
            </span>
          )}
          {repo.language && (
            <span className="strip-item">
              <LanguageDot color={languageColor(repo.language)} size={7} /> {repo.language}
            </span>
          )}
          {repo.pushedAt && <span className="strip-item faint">pushed {isoTimeAgo(repo.pushedAt)}</span>}
          {repo.archived && <Badge tone="warn">Archived</Badge>}
          {repo.fork && <Badge tone="muted">Fork</Badge>}
        </div>
        {repo.topics.length > 0 && (
          <div className="topic-row">
            {repo.topics.map((topic) => (
              <span key={topic} className="topic">
                {topic}
              </span>
            ))}
          </div>
        )}
      </header>
      <div className="detail-body">
        <div className="readme-column">
          {loading && !readme ? (
            <div className="detail-loading">
              <Spinner size={18} />
            </div>
          ) : readme ? (
            <ReadmeView markdown={withoutLeadingTitle(readme, repo.name)} context={context} onExternalLink={onOpenUrl} />
          ) : (
            <EmptyState icon={Github} compact title="No README" description="This repository has no README on its default branch." />
          )}
        </div>
      </div>
    </main>
  );
}
