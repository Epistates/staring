import { useMemo, useState } from "react";
import {
  AlertTriangle,
  Archive,
  ArrowDown,
  ArrowDownToLine,
  ArrowUp,
  BookOpen,
  CloudOff,
  Code2,
  Copy,
  ExternalLink,
  FileText,
  FolderOpen,
  FolderTree,
  GitBranch,
  GitCommitHorizontal,
  Github,
  Globe,
  History,
  MoreHorizontal,
  Package,
  Plus,
  RefreshCw,
  Scale,
  SquareTerminal,
  Star,
  X,
} from "lucide-react";
import { alignedActivity, weekStart } from "../activity";
import { formatCount, formatDate, formatNumber, plural, timeAgo } from "../format";
import { highlightText, RepoName } from "../highlight";
import { githubUrl, remoteWebUrl } from "../library";
import { withoutLeadingTitle, type MarkdownContext } from "../markdown";
import { dirName, displayPath, joinPath } from "../paths";
import { revealLabel, withShortcut } from "../platform";
import type { FileChange, RepoDetails, RepoSummary } from "../types";
import { ActivityChart, SegmentedBar } from "./charts";
import { FileBrowser } from "./FileBrowser";
import { ReadmeView } from "./ReadmeView";
import { Badge, Button, EmptyState, IconButton, MenuButton, Spinner, cx } from "./ui";

export type DetailTab = "overview" | "files" | "history" | "dependencies";

export interface RepoActions {
  openEditor: (path: string) => void;
  openTerminal: (path: string) => void;
  reveal: (path: string) => void;
  openUrl: (url: string) => void;
  copy: (text: string, label: string) => void;
  pull: (repo: RepoSummary) => void;
  fetch: (repo: RepoSummary) => void;
  refresh: (repo: RepoSummary) => void;
  setTags: (repo: RepoSummary, tags: string[]) => void;
  filterFramework: (framework: string) => void;
  previewFile: (path: string) => void;
}

function TagEditor({
  tags,
  suggestions,
  onChange,
}: {
  tags: string[];
  suggestions: string[];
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
      {tags.map((tag) => (
        <span key={tag} className="tag-chip">
          {tag}
          <button type="button" onClick={() => onChange(tags.filter((item) => item !== tag))} aria-label={`Remove ${tag}`}>
            <X size={10} strokeWidth={2.5} />
          </button>
        </span>
      ))}
      {editing ? (
        <>
          <input
            autoFocus
            value={value}
            list="tag-suggestions"
            onChange={(event) => setValue(event.currentTarget.value)}
            onBlur={commit}
            onKeyDown={(event) => {
              event.stopPropagation();
              if (event.key === "Enter") commit();
              if (event.key === "Escape") {
                setValue("");
                setEditing(false);
              }
            }}
            placeholder="tag"
            aria-label="New tag"
          />
          <datalist id="tag-suggestions">
            {suggestions
              .filter((suggestion) => !tags.includes(suggestion))
              .map((suggestion) => (
                <option key={suggestion} value={suggestion} />
              ))}
          </datalist>
        </>
      ) : (
        <button type="button" className="tag-add" onClick={() => setEditing(true)}>
          <Plus size={11} strokeWidth={2.25} /> Tag
        </button>
      )}
    </div>
  );
}

function Card({ title, children, action }: { title: string; children: React.ReactNode; action?: React.ReactNode }) {
  return (
    <section className="info-card">
      <header>
        <h3>{title}</h3>
        {action}
      </header>
      {children}
    </section>
  );
}

function StatusStrip({ repo }: { repo: RepoDetails }) {
  const status = repo.gitStatus;
  const items: React.ReactNode[] = [];
  items.push(
    <span key="branch" className="strip-item" title={status.upstream ? `Tracking ${status.upstream}` : "No upstream branch"}>
      <GitBranch size={13} strokeWidth={1.75} />
      <span className="mono">{status.detached ? "detached HEAD" : repo.branch ?? "no branch"}</span>
      {status.upstream && <span className="strip-faint mono">→ {status.upstream}</span>}
    </span>,
  );
  if (status.conflicted) {
    items.push(
      <Badge key="conflict" tone="danger">
        <AlertTriangle size={11} /> Conflicts
      </Badge>,
    );
  }
  if (status.changes > 0 || status.untracked > 0) {
    items.push(
      <Badge key="changes" tone="warn" title="Uncommitted work">
        {[status.changes > 0 && `${formatCount(status.changes)} changed`, status.untracked > 0 && `${formatCount(status.untracked)} untracked`]
          .filter(Boolean)
          .join(" · ")}
      </Badge>,
    );
  }
  if (status.ahead > 0) {
    items.push(
      <Badge key="ahead" tone="ahead">
        <ArrowUp size={11} strokeWidth={2.25} /> {formatCount(status.ahead)} to push
      </Badge>,
    );
  }
  if (status.behind > 0) {
    items.push(
      <Badge key="behind" tone="behind">
        <ArrowDown size={11} strokeWidth={2.25} /> {formatCount(status.behind)} to pull
      </Badge>,
    );
  }
  if (status.stashes > 0) {
    items.push(
      <Badge key="stash" tone="warn">
        <Archive size={11} /> {plural(status.stashes, "stash", "stashes")}
      </Badge>,
    );
  }
  if (!repo.remote) {
    items.push(
      <Badge key="remote" tone="muted" title="This repository is not backed up to a remote">
        <CloudOff size={11} /> No remote
      </Badge>,
    );
  }
  if (repo.remote && !status.dirty && !status.conflicted && status.ahead === 0 && status.behind === 0 && status.hasUpstream && status.stashes === 0) {
    items.push(
      <Badge
        key="clean"
        tone="accent"
        title={`Matches ${status.upstream ?? "its upstream"} as of the last fetch. Fetch to check for newer commits.`}
      >
        In sync
      </Badge>,
    );
  }
  if (repo.remote) {
    items.push(
      <span key="fetched" className="strip-item strip-faint" title="Ahead and behind counts are only as current as the last fetch">
        {status.lastFetchedAt ? `fetched ${timeAgo(status.lastFetchedAt)}` : "never fetched"}
      </span>,
    );
  }
  return <div className="status-strip">{items}</div>;
}

function LastCommit({ repo }: { repo: RepoDetails }) {
  if (!repo.lastCommit) return <div className="last-commit faint">No commits yet</div>;
  return (
    <div className="last-commit" title={formatDate(repo.lastCommit.timestamp)}>
      <GitCommitHorizontal size={13} strokeWidth={1.75} />
      <span className="last-commit-message">{repo.lastCommit.message}</span>
      <span className="faint">
        {repo.lastCommit.author} · {timeAgo(repo.lastCommit.timestamp)}
      </span>
    </div>
  );
}

function OverviewTab({
  repo,
  query,
  context,
  actions,
  tagSuggestions,
  onShowHistory,
}: {
  repo: RepoDetails;
  query: string;
  context: MarkdownContext | undefined;
  actions: RepoActions;
  tagSuggestions: string[];
  onShowHistory: () => void;
}) {
  const endWeek = weekStart(Math.floor(Date.now() / 1000));
  const weeks = alignedActivity(repo, endWeek);
  const yearTotal = weeks.reduce((sum, value) => sum + value, 0);
  const manifest = repo.manifestInfo;
  const homepage = repo.github?.homepage;
  const web = remoteWebUrl(repo);
  const description = repo.description && repo.description !== repo.summary ? repo.description : null;
  const languages = repo.languages.filter((language) => language.percent >= 0.5).slice(0, 6);
  const scripts = manifest?.scripts ?? [];
  const keywords = repo.keywords.filter((keyword) => !repo.frameworks.includes(keyword));
  const readme = useMemo(
    () => {
      if (!repo.readmeMarkdown) return null;
      const body = withoutLeadingTitle(repo.readmeMarkdown, repo.name);
      return body.trim() ? body : repo.readmeMarkdown;
    },
    [repo.readmeMarkdown, repo.name],
  );

  return (
    <div className="overview-tab">
      <aside className="overview-aside">
        <Card title="About">
          {description && <p className="about-description">{highlightText(description, query)}</p>}
          <dl className="facts">
            {manifest?.version && (
              <>
                <dt>Version</dt>
                <dd className="mono">{manifest.version}</dd>
              </>
            )}
            {(repo.github?.license || manifest?.license) && (
              <>
                <dt>License</dt>
                <dd>
                  <Scale size={12} strokeWidth={1.75} /> {repo.github?.license || manifest?.license}
                </dd>
              </>
            )}
            {repo.stars !== null && (
              <>
                <dt>Stars</dt>
                <dd>
                  <Star size={12} strokeWidth={1.75} /> {formatNumber(repo.stars)}
                  {repo.github && <span className="faint"> · {formatNumber(repo.github.forksCount)} forks</span>}
                </dd>
              </>
            )}
            <dt>Files</dt>
            <dd>
              {formatCount(repo.fileCount)}
              {repo.fileCount >= 6000 ? "+" : ""} source files
            </dd>
            {repo.manifest && (
              <>
                <dt>Manifest</dt>
                <dd className="mono">{repo.manifest}</dd>
              </>
            )}
          </dl>
          {(homepage || web) && (
            <div className="about-links">
              {homepage && (
                <button type="button" className="link" onClick={() => actions.openUrl(homepage)}>
                  <Globe size={12} /> {homepage.replace(/^https?:\/\//, "").replace(/\/$/, "")}
                </button>
              )}
              {web && (
                <button type="button" className="link" onClick={() => actions.openUrl(web)}>
                  <ExternalLink size={12} /> {web.replace(/^https?:\/\//, "")}
                </button>
              )}
            </div>
          )}
          {repo.github?.archived && <Badge tone="warn">Archived on GitHub</Badge>}
          {repo.github?.fork && <Badge tone="muted">Fork</Badge>}
        </Card>

        <Card
          title="Activity"
          action={
            <button type="button" className="card-link" onClick={onShowHistory}>
              History
            </button>
          }
        >
          <div className="activity-summary">
            <strong>
              {formatCount(yearTotal)}
              {repo.activityCutoff ? "+" : ""}
            </strong>{" "}
            {yearTotal === 1 ? "commit" : "commits"} in the last year
            {repo.mine && <span className="faint"> · includes yours</span>}
          </div>
          <ActivityChart weeks={weeks} endWeek={endWeek} height={44} />
        </Card>

        {languages.length > 0 && (
          <Card title="Languages">
            <SegmentedBar
              parts={languages.map((language) => ({
                name: language.name,
                value: language.percent,
                color: language.color,
              }))}
            />
            <ul className="language-legend">
              {languages.map((language) => (
                <li key={language.name}>
                  <span className="language-dot" style={{ backgroundColor: language.color }} />
                  {language.name}
                  <span className="faint">{language.percent.toFixed(language.percent < 10 ? 1 : 0)}%</span>
                </li>
              ))}
            </ul>
          </Card>
        )}

        {(repo.frameworks.length > 0 || keywords.length > 0) && (
          <Card title="Built with">
            <div className="chip-cloud">
              {repo.frameworks.map((framework) => (
                <button
                  key={framework}
                  type="button"
                  className="chip framework"
                  onClick={() => actions.filterFramework(framework)}
                  title={`Show repositories built with ${framework}`}
                >
                  {highlightText(framework, query)}
                </button>
              ))}
              {keywords.slice(0, 14).map((keyword) => (
                <span key={keyword} className="chip">
                  {highlightText(keyword, query)}
                </span>
              ))}
            </div>
          </Card>
        )}

        {scripts.length > 0 && (
          <Card title="Scripts">
            <ul className="script-list">
              {scripts.slice(0, 12).map((script) => (
                <li key={script.name}>
                  <button
                    type="button"
                    onClick={() => actions.copy(script.name, `Copied "${script.name}"`)}
                    title={`${script.command}\nClick to copy the script name`}
                  >
                    <code>{script.name}</code>
                    <span>{script.command}</span>
                  </button>
                </li>
              ))}
            </ul>
          </Card>
        )}

        <Card title="Tags">
          <TagEditor tags={repo.tags} suggestions={tagSuggestions} onChange={(tags) => actions.setTags(repo, tags)} />
        </Card>
      </aside>

      <div className="overview-readme">
        {readme ? (
          <ReadmeView
            markdown={readme}
            context={context}
            onLocalLink={actions.previewFile}
            onExternalLink={actions.openUrl}
          />
        ) : (
          <EmptyState
            icon={FileText}
            compact
            title="No README"
            description="This repository has no README at its root."
          />
        )}
      </div>
    </div>
  );
}

const CHANGE_LABELS: Record<FileChange["kind"], string> = {
  modified: "M",
  added: "A",
  deleted: "D",
  renamed: "R",
  typechange: "T",
  untracked: "?",
  conflicted: "!",
};

function HistoryTab({ repo, actions }: { repo: RepoDetails; actions: RepoActions }) {
  const web = githubUrl(repo);
  return (
    <div className="history-tab">
      <section className="history-section">
        <h3>
          Working tree
          <span className="faint">
            {repo.changes.length === 0 ? "clean" : plural(repo.changes.length, "change")}
          </span>
        </h3>
        {repo.changes.length === 0 ? (
          <p className="faint history-empty">Nothing to commit.</p>
        ) : (
          <ul className="change-list">
            {repo.changes.map((change) => (
              <li key={`${change.kind}:${change.path}`}>
                <button
                  type="button"
                  onClick={() => actions.previewFile(joinPath(repo.path, change.path))}
                  disabled={change.kind === "deleted" || change.path.endsWith("/")}
                  title={change.path}
                >
                  <span className={cx("change-kind", `kind-${change.kind}`)} title={change.kind}>
                    {CHANGE_LABELS[change.kind]}
                  </span>
                  <span className="mono change-path">{change.path}</span>
                  {change.staged && <span className="faint">staged</span>}
                </button>
              </li>
            ))}
          </ul>
        )}
      </section>

      <section className="history-section">
        <h3>
          Recent commits
          <span className="faint">{repo.recentCommits.length > 0 && `latest ${repo.recentCommits.length}`}</span>
        </h3>
        {repo.recentCommits.length === 0 ? (
          <p className="faint history-empty">No commits yet.</p>
        ) : (
          <ol className="commit-list">
            {repo.recentCommits.map((commit) => (
              <li key={commit.id} title={formatDate(commit.timestamp)}>
                <span className={cx("commit-dot", commit.mine && "mine")} />
                <span className="commit-summary">{commit.summary}</span>
                <span className="commit-meta">
                  <span>{commit.mine ? "You" : commit.author}</span>
                  <span>{timeAgo(commit.timestamp)}</span>
                  {web ? (
                    <button type="button" className="mono commit-hash" onClick={() => actions.openUrl(`${web}/commit/${commit.id}`)}>
                      {commit.id.slice(0, 7)}
                    </button>
                  ) : (
                    <button type="button" className="mono commit-hash" onClick={() => actions.copy(commit.id, "Copied commit hash")}>
                      {commit.id.slice(0, 7)}
                    </button>
                  )}
                </span>
              </li>
            ))}
          </ol>
        )}
      </section>

      <div className="history-columns">
        <section className="history-section">
          <h3>
            Branches <span className="faint">{repo.branches.length}</span>
          </h3>
          <ul className="branch-list">
            {repo.branches.map((branch) => (
              <li key={branch.name} className={cx(branch.current && "current")}>
                <GitBranch size={12} strokeWidth={1.75} />
                <span className="mono branch-name">{branch.name}</span>
                {branch.ahead > 0 && (
                  <span className="tone-ahead" title="Commits to push">
                    ↑{branch.ahead}
                  </span>
                )}
                {branch.behind > 0 && (
                  <span className="tone-behind" title="Commits to pull">
                    ↓{branch.behind}
                  </span>
                )}
                {!branch.upstream && <span className="faint">local</span>}
                <span className="faint branch-age">{timeAgo(branch.timestamp)}</span>
              </li>
            ))}
          </ul>
        </section>
        <section className="history-section">
          <h3>
            Remotes <span className="faint">{repo.remotes.length}</span>
          </h3>
          {repo.remotes.length === 0 ? (
            <p className="faint history-empty">No remotes. This work exists only on this machine.</p>
          ) : (
            <ul className="remote-list">
              {repo.remotes.map((remote) => (
                <li key={remote.name}>
                  <span className="mono">{remote.name}</span>
                  <button type="button" className="mono link" onClick={() => actions.copy(remote.url, "Copied remote URL")} title="Copy URL">
                    {remote.url}
                  </button>
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>
    </div>
  );
}

function DependenciesTab({ repo, filter, onFilter }: { repo: RepoDetails; filter: string; onFilter: () => void }) {
  const manifest = repo.manifestInfo;
  if (!manifest) {
    return <EmptyState icon={Package} compact title="No manifest" description="No package.json, Cargo.toml, pyproject.toml, go.mod or Package.swift at the root." />;
  }
  const dependencies = manifest.dependencies.filter((dependency) =>
    dependency.toLowerCase().includes(filter.trim().toLowerCase()),
  );
  return (
    <div className="dependencies-tab">
      <dl className="facts wide">
        <dt>Manifest</dt>
        <dd className="mono">{manifest.kind}</dd>
        {manifest.name && (
          <>
            <dt>Package</dt>
            <dd className="mono">{manifest.name}</dd>
          </>
        )}
        {manifest.version && (
          <>
            <dt>Version</dt>
            <dd className="mono">{manifest.version}</dd>
          </>
        )}
        {manifest.license && (
          <>
            <dt>License</dt>
            <dd>{manifest.license}</dd>
          </>
        )}
      </dl>
      {manifest.scripts.length > 0 && (
        <section className="history-section">
          <h3>Scripts</h3>
          <ul className="script-list wide">
            {manifest.scripts.map((script) => (
              <li key={script.name}>
                <code>{script.name}</code>
                <span className="mono">{script.command}</span>
              </li>
            ))}
          </ul>
        </section>
      )}
      <section className="history-section">
        <h3>
          Dependencies <span className="faint">{manifest.dependencies.length}</span>
          <button className="dependency-search" onClick={onFilter}>Filter dependencies…</button>
        </h3>
        <div className="dependency-grid">
          {!dependencies.length && filter && <span>No matches</span>}
          {dependencies.map((dependency) => (
            <span key={dependency} className="mono">
              {dependency}
            </span>
          ))}
        </div>
      </section>
    </div>
  );
}

export function RepoDetail({
  summary,
  details,
  loading,
  error,
  query,
  dependencyQuery,
  onFilterDependencies,
  tab,
  setTab,
  actions,
  pulling,
  fetching,
  editorName,
  tagSuggestions,
  localFileUrl,
}: {
  summary: RepoSummary | null;
  details: RepoDetails | null;
  loading: boolean;
  error: string | null;
  query: string;
  dependencyQuery: string;
  onFilterDependencies: () => void;
  tab: DetailTab;
  setTab: (tab: DetailTab) => void;
  actions: RepoActions;
  pulling: boolean;
  fetching: boolean;
  editorName: string;
  tagSuggestions: string[];
  localFileUrl: (path: string) => string;
}) {
  const repo = details && summary && details.id === summary.id ? details : null;
  const context = useMemo<MarkdownContext | undefined>(() => {
    if (!repo?.readmePath) return undefined;
    return { kind: "local", baseDir: dirName(repo.readmePath), toFileUrl: localFileUrl };
  }, [repo?.readmePath, localFileUrl]);

  if (!summary) {
    return (
      <main className="detail-pane">
        <div className="pane-header" data-tauri-drag-region />
        <EmptyState
          icon={BookOpen}
          title="Select a repository"
          description="Pick a project to read its README, see its history and state, and open it in your tools."
        />
      </main>
    );
  }

  const web = remoteWebUrl(summary);
  const pathLabel = displayPath(summary.path);
  const hasDependencies = Boolean(repo?.manifestInfo);

  return (
    <main className="detail-pane">
      <header className="detail-header" data-tauri-drag-region>
        <div className="detail-title-row" data-tauri-drag-region>
          <div className="detail-title" data-tauri-drag-region>
            <h1><RepoName owner={summary.remote?.owner} name={summary.name} query={query} /></h1>
            <button
              type="button"
              className="detail-path mono"
              onClick={() => actions.copy(summary.path, "Copied path")}
              title="Copy path"
            >
              {pathLabel}
              <Copy size={11} strokeWidth={1.75} />
            </button>
          </div>
          <div className="detail-actions">
            <Button variant="primary" icon={Code2} onClick={() => actions.openEditor(summary.path)} title={withShortcut(`Open in ${editorName}`, "⌘E")}>
              {editorName}
            </Button>
            <IconButton icon={SquareTerminal} label={withShortcut("Open in terminal", "⌘T")} onClick={() => actions.openTerminal(summary.path)} />
            <IconButton icon={FolderOpen} label={withShortcut(revealLabel(), "⇧⌘R")} onClick={() => actions.reveal(summary.path)} />
            {web && <IconButton icon={web.includes("github.com") ? Github : Globe} label="Open remote in browser" onClick={() => actions.openUrl(web)} />}
            {summary.remote && summary.gitStatus.behind > 0 && summary.gitStatus.hasUpstream && (
              <Button
                icon={ArrowDownToLine}
                busy={pulling}
                disabled={pulling || fetching}
                onClick={() => actions.pull(summary)}
                title="Fast-forward from upstream. Uncommitted work and diverged history are left alone."
              >
                Pull {formatCount(summary.gitStatus.behind)}
              </Button>
            )}
            {summary.remote && (
              <IconButton
                icon={RefreshCw}
                className={cx(fetching && "busy")}
                disabled={pulling || fetching}
                label={
                  summary.gitStatus.lastFetchedAt
                    ? `Fetch from remote (last fetched ${timeAgo(summary.gitStatus.lastFetchedAt)})`
                    : "Fetch from remote"
                }
                onClick={() => actions.fetch(summary)}
              />
            )}
            <MenuButton
              icon={MoreHorizontal}
              title="More actions"
              showChevron={false}
              className="icon-button"
              entries={[
                {
                  id: "pull",
                  label: pulling ? "Pulling…" : "Pull (fast-forward only)",
                  icon: ArrowDownToLine,
                  disabled: pulling || !summary.gitStatus.hasUpstream,
                  onSelect: () => actions.pull(summary),
                },
                {
                  id: "fetch",
                  label: "Fetch from remote",
                  icon: RefreshCw,
                  disabled: !summary.remote,
                  onSelect: () => actions.fetch(summary),
                },
                {
                  id: "refresh",
                  label: "Rescan this repository",
                  icon: History,
                  onSelect: () => actions.refresh(summary),
                },
                "separator",
                { id: "copy-path", label: "Copy path", icon: Copy, onSelect: () => actions.copy(summary.path, "Copied path") },
                {
                  id: "copy-cd",
                  label: "Copy cd command",
                  icon: SquareTerminal,
                  onSelect: () => actions.copy(`cd ${JSON.stringify(summary.path)}`, "Copied cd command"),
                },
                ...(summary.remote
                  ? [
                      {
                        id: "copy-remote",
                        label: "Copy remote URL",
                        icon: Copy,
                        onSelect: () => actions.copy(summary.remote!.url, "Copied remote URL"),
                      },
                    ]
                  : []),
              ]}
            />
          </div>
        </div>
        {repo ? (
          <>
            <StatusStrip repo={repo} />
            <LastCommit repo={repo} />
          </>
        ) : (
          <div className="status-strip placeholder" />
        )}
        <nav className="tabs" role="tablist">
          {(
            [
              { id: "overview", label: "Overview", icon: BookOpen },
              { id: "files", label: "Files", icon: FolderTree },
              { id: "history", label: "History", icon: History },
              ...(hasDependencies ? [{ id: "dependencies", label: "Dependencies", icon: Package }] : []),
            ] as { id: DetailTab; label: string; icon: typeof BookOpen }[]
          ).map((item) => (
            <button
              key={item.id}
              type="button"
              role="tab"
              aria-selected={tab === item.id}
              className={cx("tab", tab === item.id && "active")}
              onClick={() => setTab(item.id)}
            >
              <item.icon size={13} strokeWidth={1.75} />
              {item.label}
              {item.id === "history" && repo && repo.changes.length > 0 && (
                <span className="tab-count tone-warn">{formatCount(repo.changes.length)}</span>
              )}
            </button>
          ))}
        </nav>
      </header>

      <div className="detail-body">
        {error && !repo ? (
          <EmptyState icon={AlertTriangle} compact title="Could not read this repository" description={error} />
        ) : !repo ? (
          <div className="detail-loading">{loading && <Spinner size={18} />}</div>
        ) : tab === "files" ? (
          <FileBrowser key={repo.id} rootPath={repo.path} localFileUrl={localFileUrl} onOpenUrl={actions.openUrl} />
        ) : tab === "history" ? (
          <HistoryTab repo={repo} actions={actions} />
        ) : tab === "dependencies" && hasDependencies ? (
          <DependenciesTab repo={repo} filter={dependencyQuery} onFilter={onFilterDependencies} />
        ) : (
          <OverviewTab
            repo={repo}
            query={query}
            context={context}
            actions={actions}
            tagSuggestions={tagSuggestions}
            onShowHistory={() => setTab("history")}
          />
        )}
      </div>
    </main>
  );
}
