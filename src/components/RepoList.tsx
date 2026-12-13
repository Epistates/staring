import {
  AlertTriangle,
  ArrowDown,
  ArrowUp,
  Clock,
  FolderGit2,
  GitBranch,
  GitFork,
  Star,
} from "lucide-react";
import type { GitHubRepo, RepoSummary } from "../types";
import { formatNumber, isoTimeAgo, languageColor, timeAgo } from "../format";
import { bestSearchSnippet, highlightText, searchSnippet } from "../highlight";
import { Badge, EmptyState, LanguageDot, Spinner } from "./ui";

export interface RepoGroup {
  key: string;
  label: string;
  repos: RepoSummary[];
}

export interface StarGroup {
  key: string;
  label: string;
  repos: GitHubRepo[];
}

export function RepoList({
  groups,
  selectedId,
  onSelect,
  scanning,
  hasRoot,
  onOpenDirectory,
  showRoot,
  rootLabels,
  query,
}: {
  groups: RepoGroup[];
  selectedId: string | null;
  onSelect: (repo: RepoSummary) => void;
  scanning: boolean;
  hasRoot: boolean;
  onOpenDirectory: () => void;
  showRoot: boolean;
  rootLabels: Map<string, string>;
  query: string;
}) {
  if (!hasRoot) {
    return (
      <EmptyState
        icon={FolderGit2}
        title="Open a folder of repositories"
        description="Staring scans a directory, reads each project's README and manifest, and gives you a searchable overview."
        action={
          <button type="button" className="primary-button" onClick={onOpenDirectory}>
            Open folder
          </button>
        }
      />
    );
  }
  if (scanning && groups.length === 0) {
    return (
      <div className="list-loading">
        <Spinner size={20} />
        <span>Scanning repositories…</span>
      </div>
    );
  }
  if (groups.length === 0) {
    return (
      <EmptyState
        icon={FolderGit2}
        title="No matching repositories"
        description="Try a different search or clear the active filters."
      />
    );
  }
  return (
    <div className="repo-list">
      {groups.map((group) => (
        <section key={group.key} className="repo-group">
          {group.label && (
            <div className="group-header">
              <span>{group.label}</span>
              <span>{group.repos.length}</span>
            </div>
          )}
          {group.repos.map((repo) => (
            <button
              key={repo.id}
              type="button"
              className={`repo-card ${selectedId === repo.id ? "selected" : ""}`}
              onClick={() => onSelect(repo)}
            >
              <div className="repo-card-top">
                <span className="repo-name">{highlightText(repo.name, query)}</span>
                {repo.isStarred && <Star size={13} className="starred-icon" fill="currentColor" />}
                {repo.stars !== null && repo.stars > 0 && (
                  <span className="star-count">
                    <Star size={11} />
                    {formatNumber(repo.stars)}
                  </span>
                )}
              </div>
              {(showRoot || repo.relativePath !== repo.name) && (
                <div className="repo-path">
                  {showRoot && rootLabels.get(repo.id)
                    ? `${rootLabels.get(repo.id)}${repo.relativePath !== repo.name ? " / " : ""}`
                    : ""}
                  {repo.relativePath !== repo.name
                    ? highlightText(repo.relativePath, query)
                    : ""}
                </div>
              )}
              <p className="repo-summary">
                {highlightText(
                  bestSearchSnippet(
                    [repo.summary, repo.description, "No description available."],
                    query,
                    150,
                  ),
                  query,
                )}
              </p>
              <div className="repo-card-meta">
                {repo.primaryLanguage && (
                  <span className="meta-item">
                    <LanguageDot color={repo.languages[0]?.color || "#8b949e"} />
                    {highlightText(repo.primaryLanguage, query)}
                  </span>
                )}
                {repo.branch && (
                  <span className="meta-item">
                    <GitBranch size={11} />
                    {highlightText(repo.branch, query)}
                  </span>
                )}
                {repo.gitStatus.conflicted && (
                  <span className="meta-item status-danger">
                    <AlertTriangle size={11} /> conflicts
                  </span>
                )}
                {!repo.gitStatus.conflicted && repo.gitStatus.dirty && (
                  <span className="meta-item status-warning">
                    <AlertTriangle size={11} /> local changes
                  </span>
                )}
                {repo.gitStatus.detached && (
                  <span className="meta-item status-warning">detached</span>
                )}
                {repo.gitStatus.behind > 0 && (
                  <span className="meta-item status-behind">
                    <ArrowDown size={11} /> {repo.gitStatus.behind} behind
                  </span>
                )}
                {repo.gitStatus.ahead > 0 && (
                  <span className="meta-item status-ahead">
                    <ArrowUp size={11} /> {repo.gitStatus.ahead} ahead
                  </span>
                )}
                {!repo.gitStatus.hasUpstream && (
                  <span className="meta-item">no upstream</span>
                )}
                {repo.lastCommit && (
                  <span className="meta-item">
                    <Clock size={11} />
                    {timeAgo(repo.lastCommit.timestamp)}
                  </span>
                )}
              </div>
              {(repo.frameworks.length > 0 || repo.tags.length > 0) && (
                <div className="repo-card-tags">
                  {repo.tags.slice(0, 3).map((tag) => (
                    <Badge key={tag} className="tag-badge">
                      {highlightText(tag, query)}
                    </Badge>
                  ))}
                  {repo.frameworks.slice(0, 3).map((framework) => (
                    <Badge key={framework}>{highlightText(framework, query)}</Badge>
                  ))}
                </div>
              )}
            </button>
          ))}
        </section>
      ))}
    </div>
  );
}

export function StarList({
  groups,
  selectedName,
  onSelect,
  loading,
  hasToken,
  error,
  onOpenSettings,
  onRefresh,
  query,
}: {
  groups: StarGroup[];
  selectedName: string | null;
  onSelect: (repo: GitHubRepo) => void;
  loading: boolean;
  hasToken: boolean;
  error: string | null;
  onOpenSettings: () => void;
  onRefresh: () => void;
  query: string;
}) {
  if (!hasToken) {
    return (
      <EmptyState
        icon={Star}
        title="Connect your GitHub stars"
        description="Add a personal access token to browse your starred repositories and their READMEs, even offline."
        action={
          <button type="button" className="primary-button" onClick={onOpenSettings}>
            Open settings
          </button>
        }
      />
    );
  }
  if (loading && groups.length === 0) {
    return (
      <div className="list-loading">
        <Spinner size={20} />
        <span>Loading starred repositories…</span>
      </div>
    );
  }
  if (error && groups.length === 0) {
    return (
      <EmptyState
        icon={Star}
        title="Could not load stars"
        description={error}
        action={
          <button type="button" className="primary-button" onClick={onRefresh}>
            Try again
          </button>
        }
      />
    );
  }
  if (groups.length === 0) {
    return (
      <EmptyState
        icon={Star}
        title="No matching stars"
        description="Try a different search query."
      />
    );
  }
  return (
    <div className="repo-list">
      {groups.map((group) => (
        <section key={group.key} className="repo-group">
          {group.label && (
            <div className="group-header">
              <span>{group.label}</span>
              <span>{group.repos.length}</span>
            </div>
          )}
          {group.repos.map((repo) => (
            <button
              key={repo.fullName}
              type="button"
              className={`repo-card ${selectedName === repo.fullName ? "selected" : ""}`}
              onClick={() => onSelect(repo)}
            >
              <div className="repo-card-top">
                <span className="repo-owner">{highlightText(repo.owner, query)}/</span>
                <span className="repo-name">{highlightText(repo.name, query)}</span>
                {repo.archived && <Badge>archived</Badge>}
              </div>
              <p className="repo-summary">
                {highlightText(
                  searchSnippet(repo.description || "No description available.", query, 150),
                  query,
                )}
              </p>
              <div className="repo-card-meta">
                {repo.language && (
                  <span className="meta-item">
                    <LanguageDot color={languageColor(repo.language)} />
                    {highlightText(repo.language, query)}
                  </span>
                )}
                <span className="meta-item">
                  <Star size={11} />
                  {formatNumber(repo.stargazersCount)}
                </span>
                <span className="meta-item">
                  <GitFork size={11} />
                  {formatNumber(repo.forksCount)}
                </span>
                <span className="meta-item">
                  <Clock size={11} />
                  {isoTimeAgo(repo.pushedAt)}
                </span>
              </div>
              {repo.topics.length > 0 && (
                <div className="repo-card-tags">
                  {repo.topics.slice(0, 4).map((topic) => (
                    <Badge key={topic}>{highlightText(topic, query)}</Badge>
                  ))}
                </div>
              )}
            </button>
          ))}
        </section>
      ))}
    </div>
  );
}
