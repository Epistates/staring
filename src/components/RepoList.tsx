import { memo, useEffect, useRef, type ReactNode, type RefObject } from "react";
import {
  AlertTriangle,
  Archive,
  ArrowDown,
  ArrowUp,
  ChevronRight,
  CloudOff,
  FolderPlus,
  GitBranch,
  Rows3,
  Rows4,
  Search,
  SearchX,
  Star,
  X,
} from "lucide-react";
import { alignedActivity } from "../activity";
import { formatCount, timeAgo } from "../format";
import { bestSearchSnippet, highlightText } from "../highlight";
import type { Facets, RepoGroup } from "../library";
import type { Density, Grouping, RepoSummary, SortKey } from "../types";
import { Sparkline } from "./charts";
import { Button, EmptyState, Kbd, LanguageDot, MenuButton, Spinner, cx } from "./ui";

const DEFAULT_BRANCHES = new Set(["main", "master", "trunk", "develop"]);

export const GROUPING_LABELS: Record<Grouping, string> = {
  none: "No grouping",
  age: "Last activity",
  language: "Language",
  owner: "Owner",
  root: "Folder",
  folder: "Parent folder",
  tag: "Tag",
};

export const SORT_LABELS: Record<SortKey, string> = {
  activity: "Most recent",
  busy: "Busiest (12 weeks)",
  name: "Name",
  stars: "Stars",
  language: "Language",
};

export function StatusIcons({ repo, compact }: { repo: RepoSummary; compact?: boolean }) {
  const status = repo.gitStatus;
  const changed = status.changes + status.untracked;
  return (
    <span className="status-icons">
      {repo.isStarred && (
        <span className="status-icon tone-star" title="Starred on GitHub">
          <Star size={11} fill="currentColor" strokeWidth={0} />
        </span>
      )}
      {status.conflicted ? (
        <span className="status-icon tone-danger" title="Unresolved conflicts">
          <AlertTriangle size={11} strokeWidth={2} />
        </span>
      ) : (
        changed > 0 && (
          <span
            className="status-icon tone-warn"
            title={`${status.changes} changed, ${status.untracked} untracked`}
          >
            <span className="status-dot" />
            {!compact && formatCount(changed)}
          </span>
        )
      )}
      {status.ahead > 0 && (
        <span className="status-icon tone-ahead" title={`${status.ahead} unpushed commits`}>
          <ArrowUp size={11} strokeWidth={2.25} />
          {formatCount(status.ahead)}
        </span>
      )}
      {status.behind > 0 && (
        <span className="status-icon tone-behind" title={`${status.behind} commits to pull`}>
          <ArrowDown size={11} strokeWidth={2.25} />
          {formatCount(status.behind)}
        </span>
      )}
      {status.stashes > 0 && (
        <span className="status-icon tone-warn" title={`${status.stashes} stashed`}>
          <Archive size={11} strokeWidth={2} />
          {!compact && status.stashes}
        </span>
      )}
      {!repo.remote && (
        <span className="status-icon tone-muted" title="No remote: not backed up">
          <CloudOff size={11} strokeWidth={2} />
        </span>
      )}
    </span>
  );
}

interface RowProps {
  repo: RepoSummary;
  selected: boolean;
  density: Density;
  query: string;
  endWeek: number;
  location: string | null;
  readmeSnippet: string | null;
  onSelect: (repo: RepoSummary) => void;
  onOpen: (repo: RepoSummary) => void;
  onContextMenu: (repo: RepoSummary, x: number, y: number) => void;
}

const RepoRow = memo(function RepoRow({
  repo,
  selected,
  density,
  query,
  endWeek,
  location,
  readmeSnippet,
  onSelect,
  onOpen,
  onContextMenu,
}: RowProps) {
  const weeks = alignedActivity(repo, endWeek);
  const language = repo.primaryLanguage;
  const languageColor =
    repo.languages.find((stat) => stat.name === language)?.color ?? "#8b949e";
  const branch =
    repo.gitStatus.detached ? "detached" : repo.branch && !DEFAULT_BRANCHES.has(repo.branch) ? repo.branch : null;
  const handlers = {
    onClick: () => onSelect(repo),
    onDoubleClick: () => onOpen(repo),
    onContextMenu: (event: React.MouseEvent) => {
      event.preventDefault();
      onSelect(repo);
      onContextMenu(repo, event.clientX, event.clientY);
    },
  };

  if (density === "compact") {
    return (
      <button
        type="button"
        role="option"
        aria-selected={selected}
        data-repo-id={repo.id}
        className={cx("repo-row compact", selected && "selected")}
        {...handlers}
      >
        <LanguageDot color={language ? languageColor : "transparent"} />
        <span className="repo-name">{highlightText(repo.name, query)}</span>
        {location && <span className="repo-location">{location}</span>}
        <StatusIcons repo={repo} compact />
        <span className="repo-age">{timeAgo(repo.lastModified)}</span>
        <Sparkline weeks={weeks} width={40} height={12} />
      </button>
    );
  }

  const summary = query
    ? bestSearchSnippet([repo.summary, repo.description], query, 160)
    : repo.summary || repo.description || "";

  return (
    <button
      type="button"
      role="option"
      aria-selected={selected}
      data-repo-id={repo.id}
      className={cx("repo-row", selected && "selected")}
      {...handlers}
    >
      <span className="repo-row-top">
        <span className="repo-name">{highlightText(repo.name, query)}</span>
        <StatusIcons repo={repo} />
      </span>
      {location && <span className="repo-location">{highlightText(location, query)}</span>}
      {readmeSnippet ? (
        <span className="repo-summary readme-snippet">
          <span className="snippet-source">README</span>
          {highlightText(readmeSnippet, query)}
        </span>
      ) : summary ? (
        <span className="repo-summary">{highlightText(summary, query)}</span>
      ) : (
        <span className="repo-summary empty">No description</span>
      )}
      <span className="repo-meta">
        {language && (
          <span className="meta">
            <LanguageDot color={languageColor} />
            {highlightText(language, query)}
          </span>
        )}
        <span className="meta" title={repo.lastCommit?.message}>
          {repo.lastModified ? timeAgo(repo.lastModified) : "no commits"}
        </span>
        {branch && (
          <span className="meta branch" title={`On ${branch}`}>
            <GitBranch size={11} strokeWidth={2} />
            {highlightText(branch, query)}
          </span>
        )}
        <span className="meta-spacer" />
        <Sparkline weeks={weeks} />
      </span>
    </button>
  );
});

export interface RepoListProps {
  title: string;
  description?: string;
  totalCount: number;
  groups: RepoGroup[];
  readmeOnly: RepoSummary[];
  readmeSnippets: Map<string, string>;
  readmeSearching: boolean;
  selectedId: string | null;
  query: string;
  setQuery: (value: string) => void;
  searchRef: RefObject<HTMLInputElement | null>;
  facets: Facets;
  onToggleFacet: (kind: keyof Facets, value: string) => void;
  onClearFilters: () => void;
  grouping: Grouping;
  setGrouping: (value: Grouping) => void;
  sort: SortKey;
  setSort: (value: SortKey) => void;
  density: Density;
  setDensity: (value: Density) => void;
  collapsed: Set<string>;
  onToggleGroup: (key: string) => void;
  locationFor: (repo: RepoSummary) => string | null;
  endWeek: number;
  onSelect: (repo: RepoSummary) => void;
  onOpen: (repo: RepoSummary) => void;
  onContextMenu: (repo: RepoSummary, x: number, y: number) => void;
  hasRoots: boolean;
  scanning: boolean;
  onAddRoot: () => void;
  headerActions?: ReactNode;
}

export function RepoList(props: RepoListProps) {
  const {
    groups,
    selectedId,
    query,
    density,
    collapsed,
    readmeOnly,
    readmeSnippets,
    facets,
  } = props;
  const listRef = useRef<HTMLDivElement>(null);
  const visibleCount = groups.reduce((sum, group) => sum + group.repos.length, 0);
  const activeFacets: { kind: keyof Facets; value: string }[] = [
    ...facets.languages.map((value) => ({ kind: "languages" as const, value })),
    ...facets.frameworks.map((value) => ({ kind: "frameworks" as const, value })),
    ...facets.tags.map((value) => ({ kind: "tags" as const, value })),
  ];

  useEffect(() => {
    if (!selectedId) return;
    const element = listRef.current?.querySelector<HTMLElement>(
      `[data-repo-id="${CSS.escape(selectedId)}"]`,
    );
    element?.scrollIntoView({ block: "nearest" });
  }, [selectedId]);

  const row = (repo: RepoSummary, snippet: string | null = null) => (
    <RepoRow
      key={repo.id}
      repo={repo}
      selected={repo.id === selectedId}
      density={density}
      query={query}
      endWeek={props.endWeek}
      location={props.locationFor(repo)}
      readmeSnippet={snippet}
      onSelect={props.onSelect}
      onOpen={props.onOpen}
      onContextMenu={props.onContextMenu}
    />
  );

  let body: ReactNode;
  if (!props.hasRoots) {
    body = (
      <EmptyState
        icon={FolderPlus}
        title="Add a folder of repositories"
        description="Staring finds every Git repository inside, reads its README, manifest and history, and shows you what's there."
        action={
          <Button variant="primary" icon={FolderPlus} onClick={props.onAddRoot} shortcut="⌘O">
            Add folder
          </Button>
        }
      />
    );
  } else if (props.scanning && props.totalCount === 0) {
    body = (
      <div className="list-loading">
        <Spinner size={18} />
        <span>Finding repositories…</span>
      </div>
    );
  } else if (visibleCount === 0 && readmeOnly.length === 0) {
    body = (
      <EmptyState
        icon={query ? SearchX : Search}
        compact
        title={query ? `Nothing matches "${query}"` : "Nothing here"}
        description={
          query
            ? props.readmeSearching
              ? "Searching READMEs…"
              : "Names, descriptions, tags, topics and READMEs were searched."
            : activeFacets.length > 0
              ? "No repositories in this view match the active filters."
              : props.description
        }
        action={
          (query || activeFacets.length > 0) && (
            <Button variant="secondary" onClick={props.onClearFilters}>
              Clear search and filters
            </Button>
          )
        }
      />
    );
  } else {
    body = (
      <div className="repo-list" role="listbox" aria-label={props.title} ref={listRef}>
        {groups.map((group) => {
          const isCollapsed = collapsed.has(group.key);
          return (
            <section key={group.key} className="repo-group">
              {group.label && (
                <button
                  type="button"
                  className="group-header"
                  onClick={() => props.onToggleGroup(group.key)}
                  aria-expanded={!isCollapsed}
                >
                  <ChevronRight size={12} strokeWidth={2.25} className={cx("group-chevron", !isCollapsed && "open")} />
                  <span>{group.label}</span>
                  <span className="group-count">{formatCount(group.repos.length)}</span>
                </button>
              )}
              {!isCollapsed && group.repos.map((repo) => row(repo, readmeSnippets.get(repo.id) ?? null))}
            </section>
          );
        })}
        {readmeOnly.length > 0 && (
          <section className="repo-group">
            <div className="group-header static">
              <span>Mentioned in README</span>
              <span className="group-count">{formatCount(readmeOnly.length)}</span>
            </div>
            {readmeOnly.map((repo) => row(repo, readmeSnippets.get(repo.id) ?? null))}
          </section>
        )}
      </div>
    );
  }

  return (
    <section className="list-pane" aria-label={props.title}>
      <header className="pane-header list-header" data-tauri-drag-region>
        <div className="list-title" data-tauri-drag-region>
          <h1 data-tauri-drag-region>{props.title}</h1>
          <span className="list-count" data-tauri-drag-region>
            {query || activeFacets.length > 0
              ? `${formatCount(visibleCount + readmeOnly.length)} of ${formatCount(props.totalCount)}`
              : formatCount(props.totalCount)}
          </span>
        </div>
        <div className="list-header-actions">{props.headerActions}</div>
      </header>
      <div className="list-toolbar">
        <label className="search-field">
          <Search size={14} strokeWidth={2} />
          <input
            ref={props.searchRef}
            value={query}
            onChange={(event) => props.setQuery(event.currentTarget.value)}
            placeholder="Search repositories"
            spellCheck={false}
            aria-label="Filter repositories"
          />
          {props.readmeSearching && <Spinner size={12} />}
          {query ? (
            <button type="button" className="search-clear" onClick={() => props.setQuery("")} aria-label="Clear search">
              <X size={13} />
            </button>
          ) : (
            <Kbd>/</Kbd>
          )}
        </label>
        <MenuButton
          title="Group by"
          label={GROUPING_LABELS[props.grouping]}
          entries={[
            { heading: "Group by" },
            ...(Object.keys(GROUPING_LABELS) as Grouping[]).map((key) => ({
              id: key,
              label: GROUPING_LABELS[key],
              checked: props.grouping === key,
              onSelect: () => props.setGrouping(key),
            })),
            "separator",
            { heading: "Sort by" },
            ...(Object.keys(SORT_LABELS) as SortKey[]).map((key) => ({
              id: `sort-${key}`,
              label: SORT_LABELS[key],
              checked: props.sort === key,
              onSelect: () => props.setSort(key),
            })),
          ]}
        />
        <button
          type="button"
          className="icon-button"
          onClick={() => props.setDensity(density === "compact" ? "comfortable" : "compact")}
          title={density === "compact" ? "Comfortable rows" : "Compact rows"}
          aria-label={density === "compact" ? "Comfortable rows" : "Compact rows"}
        >
          {density === "compact" ? <Rows3 size={15} strokeWidth={1.75} /> : <Rows4 size={15} strokeWidth={1.75} />}
        </button>
      </div>
      {activeFacets.length > 0 && (
        <div className="facet-chips">
          {activeFacets.map((facet) => (
            <button
              key={`${facet.kind}:${facet.value}`}
              type="button"
              className="facet-chip"
              onClick={() => props.onToggleFacet(facet.kind, facet.value)}
              title="Remove filter"
            >
              <span className="facet-kind">
                {facet.kind === "languages" ? "Language" : facet.kind === "tags" ? "Tag" : "Built with"}
              </span>
              {facet.value}
              <X size={11} strokeWidth={2.25} />
            </button>
          ))}
          <button type="button" className="facet-clear" onClick={props.onClearFilters}>
            Clear
          </button>
        </div>
      )}
      {query && visibleCount > 0 && <div className="list-note">Best matches first</div>}
      {body}
    </section>
  );
}
