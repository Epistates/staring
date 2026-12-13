import { useMemo, useState } from "react";
import {
  Archive,
  ArrowDownToLine,
  AlertTriangle,
  BookOpen,
  Clock,
  Code2,
  ExternalLink,
  Eye,
  FileText,
  FolderOpen,
  GitBranch,
  GitFork,
  Github,
  Globe,
  Plus,
  Star,
  Tag,
  X,
} from "lucide-react";
import type { GitHubRepo, RepoDetails, RepoSummary } from "../types";
import { formatNumber, isoTimeAgo, languageColor, timeAgo } from "../format";
import { bestSearchText, highlightText } from "../highlight";
import { FileTree } from "./FileTree";
import { ReadmeView } from "./ReadmeView";
import { Badge, EmptyState, LanguageDot, Spinner } from "./ui";

type Tab = "overview" | "files" | "details";

function TagEditor({
  tags,
  onChange,
}: {
  tags: string[];
  onChange: (tags: string[]) => void;
}) {
  const [value, setValue] = useState("");
  const [editing, setEditing] = useState(false);

  function commit() {
    const tag = value.trim().toLowerCase();
    if (tag && !tags.includes(tag)) onChange([...tags, tag]);
    setValue("");
    setEditing(false);
  }

  return (
    <div className="tag-editor">
      <Tag size={13} />
      {tags.map((tag) => (
        <span key={tag} className="editable-tag">
          {tag}
          <button type="button" onClick={() => onChange(tags.filter((item) => item !== tag))}>
            <X size={11} />
          </button>
        </span>
      ))}
      {editing ? (
        <input
          autoFocus
          value={value}
          onChange={(event) => setValue(event.currentTarget.value)}
          onBlur={commit}
          onKeyDown={(event) => {
            if (event.key === "Enter") commit();
            if (event.key === "Escape") {
              setValue("");
              setEditing(false);
            }
          }}
          placeholder="tag name"
        />
      ) : (
        <button type="button" className="add-tag-button" onClick={() => setEditing(true)}>
          <Plus size={12} /> Add tag
        </button>
      )}
    </div>
  );
}

function LanguageBar({ repo }: { repo: RepoSummary }) {
  if (repo.languages.length === 0) return null;
  const visible = repo.languages.slice(0, 8);
  return (
    <div className="language-section">
      <div className="language-bar">
        {visible.map((language) => (
          <span
            key={language.name}
            style={{ width: `${Math.max(language.percent, 1)}%`, backgroundColor: language.color }}
            title={`${language.name} ${language.percent}%`}
          />
        ))}
      </div>
      <div className="language-legend">
        {visible.map((language) => (
          <span key={language.name}>
            <LanguageDot color={language.color} size={8} />
            {language.name}
            <em>{language.percent}%</em>
          </span>
        ))}
      </div>
    </div>
  );
}

function githubUrlFor(repo: RepoSummary): string | null {
  if (repo.github?.htmlUrl) return repo.github.htmlUrl;
  if (
    repo.remote?.owner &&
    repo.remote.repo &&
    repo.remote.host.toLowerCase() === "github.com"
  ) {
    return `https://github.com/${repo.remote.owner}/${repo.remote.repo}`;
  }
  return null;
}

function markdownContextFor(repo: RepoSummary) {
  const fullName = repo.github?.fullName ??
    (repo.remote?.owner &&
    repo.remote.repo &&
    repo.remote.host.toLowerCase() === "github.com"
      ? `${repo.remote.owner}/${repo.remote.repo}`
      : null);
  if (!fullName) return undefined;
  return { fullName, branch: repo.github?.defaultBranch ?? "HEAD" };
}

export function RepoDetail({
  details,
  loading,
  onOpenPath,
  onRevealPath,
  onOpenEditor,
  onOpenUrl,
  onTagsChanged,
  onPreviewFile,
  onPull,
  pulling,
  query,
}: {
  details: RepoDetails | null;
  loading: boolean;
  onOpenPath: (path: string) => void;
  onRevealPath: (path: string) => void;
  onOpenEditor: (path: string) => void;
  onOpenUrl: (url: string) => void;
  onTagsChanged: (path: string, tags: string[]) => void;
  onPreviewFile: (path: string) => void;
  onPull: (path: string) => void;
  pulling: boolean;
  query: string;
}) {
  const [tab, setTab] = useState<Tab>("overview");
  const repo = details;

  if (loading && !repo) {
    return (
      <div className="detail-loading">
        <Spinner size={22} />
      </div>
    );
  }
  if (!repo) {
    return (
      <EmptyState
        icon={BookOpen}
        title="Select a repository"
        description="Pick a project from the list to read its README, inspect its structure, and see what it does."
      />
    );
  }
  const githubUrl = githubUrlFor(repo);
  const markdownContext = markdownContextFor(repo);
  const manifest = repo.manifestInfo;
  const description = bestSearchText([repo.description, repo.summary], query);

  return (
    <div className="repo-detail">
      <div className="detail-header">
        <div className="detail-title-row">
          <div>
            <h1>{highlightText(repo.name, query)}</h1>
            <div className="detail-path" title={repo.path}>
              {highlightText(repo.relativePath, query)}
            </div>
          </div>
          <div className="detail-actions">
            <button type="button" className="secondary-button" onClick={() => onOpenPath(repo.path)}>
              <FolderOpen size={14} /> Open
            </button>
            <button type="button" className="secondary-button" onClick={() => onRevealPath(repo.path)}>
              <Eye size={14} /> Reveal
            </button>
            <button type="button" className="secondary-button" onClick={() => onOpenEditor(repo.path)}>
              <Code2 size={14} /> Editor
            </button>
            <button
              type="button"
              className="secondary-button"
              onClick={() => onPull(repo.path)}
              disabled={pulling}
              title="Fast-forward this repository from its upstream"
            >
              {pulling ? <Spinner size={14} /> : <ArrowDownToLine size={14} />}
              {pulling ? "Pulling" : "Pull"}
            </button>
            {githubUrl && (
              <button type="button" className="secondary-button" onClick={() => onOpenUrl(githubUrl)}>
                <Github size={14} /> GitHub
              </button>
            )}
          </div>
        </div>

        {description && (
          <p className="detail-description">
            {highlightText(description, query)}
          </p>
        )}

        <div className="detail-stats">
          {repo.stars !== null && (
            <span>
              <Star size={14} /> {formatNumber(repo.stars)} stars
            </span>
          )}
          {repo.github && (
            <span>
              <GitFork size={14} /> {formatNumber(repo.github.forksCount)} forks
            </span>
          )}
          {repo.branch && (
            <span>
              <GitBranch size={14} /> {highlightText(repo.branch, query)}
            </span>
          )}
          {repo.lastCommit && (
            <span title={repo.lastCommit.message}>
              <Clock size={14} /> {timeAgo(repo.lastCommit.timestamp)}
            </span>
          )}
          {repo.manifest && <span>{repo.manifest}</span>}
          {repo.github?.license && <span>{repo.github.license}</span>}
          {repo.github?.archived && (
            <Badge className="warning-badge">
              <Archive size={11} /> archived
            </Badge>
          )}
          {repo.gitStatus.conflicted && (
            <Badge className="danger-badge">
              <AlertTriangle size={11} /> conflicts
            </Badge>
          )}
          {!repo.gitStatus.conflicted && repo.gitStatus.dirty && (
            <Badge className="warning-badge">
              <AlertTriangle size={11} /> local changes
            </Badge>
          )}
          {repo.gitStatus.behind > 0 && (
            <Badge className="sync-badge">
              <ArrowDownToLine size={11} /> {repo.gitStatus.behind} behind
            </Badge>
          )}
          {repo.gitStatus.ahead > 0 && (
            <Badge className="sync-badge">{repo.gitStatus.ahead} ahead</Badge>
          )}
          {!repo.gitStatus.hasUpstream && <Badge>no upstream</Badge>}
        </div>

        <LanguageBar repo={repo} />

        {(repo.frameworks.length > 0 || repo.keywords.length > 0) && (
          <div className="detail-keywords">
            {repo.frameworks.map((framework) => (
              <Badge key={framework} className="framework-badge">
                {highlightText(framework, query)}
              </Badge>
            ))}
            {repo.keywords.slice(0, 14).map((keyword) => (
              <Badge key={keyword}>{highlightText(keyword, query)}</Badge>
            ))}
          </div>
        )}

        <TagEditor tags={repo.tags} onChange={(tags) => onTagsChanged(repo.path, tags)} />

        <div className="detail-tabs">
          <button
            type="button"
            className={tab === "overview" ? "active" : ""}
            onClick={() => setTab("overview")}
          >
            <BookOpen size={14} /> Overview
          </button>
          <button
            type="button"
            className={tab === "files" ? "active" : ""}
            onClick={() => setTab("files")}
          >
            <FileText size={14} /> Files
          </button>
          <button
            type="button"
            className={tab === "details" ? "active" : ""}
            onClick={() => setTab("details")}
          >
            <Code2 size={14} /> Details
          </button>
        </div>
      </div>

      <div className="detail-content">
        {tab === "overview" && (
          <>
            {repo.readmeMarkdown ? (
              <ReadmeView markdown={repo.readmeMarkdown} context={markdownContext} />
            ) : (
              <EmptyState
                icon={FileText}
                title="No README found"
                description="This repository does not have a README file at its root."
              />
            )}
          </>
        )}
        {tab === "files" && <FileTree rootPath={repo.path} onPreview={onPreviewFile} />}
        {tab === "details" && (
          <div className="details-grid">
            <section>
              <h3>Git</h3>
              <dl>
                <dt>Branch</dt>
                <dd>{repo.branch ?? "unknown"}</dd>
                <dt>Last commit</dt>
                <dd>
                  {repo.lastCommit ? (
                    <>
                      {repo.lastCommit.message}
                      <span className="muted">
                        {" "}— {repo.lastCommit.author}, {timeAgo(repo.lastCommit.timestamp)}
                      </span>
                    </>
                  ) : (
                    "unknown"
                  )}
                </dd>
                <dt>Remote</dt>
                <dd className="wrap">{repo.remote?.url ?? "none"}</dd>
                <dt>Upstream</dt>
                <dd className="wrap">{repo.gitStatus.upstream ?? "not configured"}</dd>
                <dt>Sync state</dt>
                <dd>
                  {repo.gitStatus.conflicted
                    ? "Unresolved conflicts"
                    : repo.gitStatus.dirty
                      ? "Local changes"
                      : repo.gitStatus.detached
                        ? "Detached HEAD"
                        : !repo.gitStatus.hasUpstream
                          ? "No upstream"
                          : `${repo.gitStatus.ahead} ahead, ${repo.gitStatus.behind} behind`}
                </dd>
                <dt>Files scanned</dt>
                <dd>{repo.fileCount}</dd>
              </dl>
            </section>
            {manifest && (
              <section>
                <h3>{manifest.kind}</h3>
                <dl>
                  <dt>Name</dt>
                  <dd>{manifest.name ?? "—"}</dd>
                  <dt>Version</dt>
                  <dd>{manifest.version ?? "—"}</dd>
                  <dt>License</dt>
                  <dd>{manifest.license ?? "—"}</dd>
                  <dt>Dependencies</dt>
                  <dd>{manifest.dependencies.length}</dd>
                </dl>
                {manifest.scripts.length > 0 && (
                  <>
                    <h4>Scripts</h4>
                    <div className="script-list">
                      {manifest.scripts.map((script) => (
                        <div key={script.name}>
                          <code>{script.name}</code>
                          <span>{script.command}</span>
                        </div>
                      ))}
                    </div>
                  </>
                )}
                {manifest.dependencies.length > 0 && (
                  <>
                    <h4>Dependencies</h4>
                    <div className="dependency-list">
                      {manifest.dependencies.slice(0, 80).map((dependency) => (
                        <Badge key={dependency}>{dependency}</Badge>
                      ))}
                    </div>
                  </>
                )}
              </section>
            )}
          </div>
        )}
      </div>
    </div>
  );
}

export function StarDetail({
  repo,
  readme,
  loading,
  localMatch,
  onOpenUrl,
  onOpenLocal,
  onRefresh,
}: {
  repo: GitHubRepo;
  readme: string | null;
  loading: boolean;
  localMatch: RepoSummary | null;
  onOpenUrl: (url: string) => void;
  onOpenLocal: (repo: RepoSummary) => void;
  onRefresh: () => void;
}) {
  const context = useMemo(
    () => ({ fullName: repo.fullName, branch: repo.defaultBranch }),
    [repo.fullName, repo.defaultBranch],
  );
  return (
    <div className="repo-detail">
      <div className="detail-header">
        <div className="detail-title-row">
          <div>
            <h1>
              <span className="detail-owner">{repo.owner}/</span>
              {repo.name}
            </h1>
            <div className="detail-path">{repo.fullName}</div>
          </div>
          <div className="detail-actions">
            <button type="button" className="secondary-button" onClick={onRefresh}>
              <Clock size={14} /> Refresh
            </button>
            {localMatch && (
              <button type="button" className="secondary-button" onClick={() => onOpenLocal(localMatch)}>
                <FolderOpen size={14} /> Local copy
              </button>
            )}
            <button type="button" className="secondary-button" onClick={() => onOpenUrl(repo.htmlUrl)}>
              <Github size={14} /> GitHub
            </button>
            {repo.homepage && (
              <button
                type="button"
                className="secondary-button"
                onClick={() => onOpenUrl(repo.homepage as string)}
              >
                <Globe size={14} /> Website
              </button>
            )}
          </div>
        </div>

        {repo.description && <p className="detail-description">{repo.description}</p>}

        <div className="detail-stats">
          <span>
            <Star size={14} /> {formatNumber(repo.stargazersCount)} stars
          </span>
          <span>
            <GitFork size={14} /> {formatNumber(repo.forksCount)} forks
          </span>
          <span>
            <Eye size={14} /> {formatNumber(repo.openIssuesCount)} issues
          </span>
          {repo.language && (
            <span>
              <LanguageDot color={languageColor(repo.language)} /> {repo.language}
            </span>
          )}
          <span>
            <Clock size={14} /> pushed {isoTimeAgo(repo.pushedAt)}
          </span>
          {repo.license && <span>{repo.license}</span>}
          {repo.archived && (
            <Badge className="warning-badge">
              <Archive size={11} /> archived
            </Badge>
          )}
          {repo.fork && <Badge>fork</Badge>}
        </div>

        {repo.topics.length > 0 && (
          <div className="detail-keywords">
            {repo.topics.map((topic) => (
              <Badge key={topic}>{topic}</Badge>
            ))}
          </div>
        )}
      </div>
      <div className="detail-content">
        {loading && !readme ? (
          <div className="detail-loading">
            <Spinner size={20} />
          </div>
        ) : readme ? (
          <ReadmeView markdown={readme} context={context} />
        ) : (
          <EmptyState
            icon={FileText}
            title="No README available"
            description="This repository does not have a README, or it could not be loaded."
            action={
              <button type="button" className="secondary-button" onClick={() => onOpenUrl(repo.htmlUrl)}>
                <ExternalLink size={14} /> View on GitHub
              </button>
            }
          />
        )}
      </div>
    </div>
  );
}
