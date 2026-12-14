import { useMemo, useState, type ReactNode } from "react";
import {
  Archive,
  ArrowDown,
  ArrowUp,
  CircleDot,
  CloudOff,
  FolderPlus,
  GitBranchPlus,
  RefreshCw,
} from "lucide-react";
import type { LucideIcon } from "lucide-react";
import { formatCount, plural, timeAgo } from "../format";
import {
  AGE_BUCKETS,
  SMART_VIEW_BY_ID,
  libraryStats,
  pulseRows,
  type SmartViewId,
} from "../library";
import { baseName, displayPath, isWithinRoot } from "../paths";
import type { RepoSummary } from "../types";
import { ActivityChart, CountBars, PulseHeatmap } from "./charts";
import type { ViewId } from "./Sidebar";
import { Button, EmptyState, Spinner, cx } from "./ui";

const PULSE_ROWS = 12;
const PULSE_MAX = 60;

const ATTENTION: { id: SmartViewId; icon: LucideIcon; tone: string; verb: string }[] = [
  { id: "uncommitted", icon: CircleDot, tone: "warn", verb: "have uncommitted work" },
  { id: "unpushed", icon: ArrowUp, tone: "ahead", verb: "have commits to push" },
  { id: "stashed", icon: Archive, tone: "warn", verb: "have stashed work" },
  { id: "behind", icon: ArrowDown, tone: "behind", verb: "are behind upstream" },
  { id: "noRemote", icon: CloudOff, tone: "muted", verb: "have no remote" },
  { id: "offTrack", icon: GitBranchPlus, tone: "muted", verb: "aren't tracking a branch" },
];

function Tile({
  label,
  value,
  detail,
  onClick,
  tone,
  delay,
}: {
  label: string;
  value: number;
  detail?: string;
  onClick?: () => void;
  tone?: string;
  delay: number;
}) {
  return (
    <button
      type="button"
      className={cx("stat-tile", tone && `tone-${tone}`)}
      onClick={onClick}
      disabled={!onClick}
      style={{ animationDelay: `${delay}ms` }}
    >
      <span className="stat-label">{label}</span>
      <span className="stat-value">{formatCount(value)}</span>
      {detail && <span className="stat-detail">{detail}</span>}
    </button>
  );
}

function narrative(stats: ReturnType<typeof libraryStats>, folders: number): string {
  const parts: string[] = [];
  parts.push(
    `${plural(stats.total, "repository", "repositories")}${folders > 1 ? ` across ${folders} folders` : ""}.`,
  );
  if (stats.total > 0) {
    const share = Math.round((stats.activeMonth / stats.total) * 100);
    parts.push(
      stats.activeMonth > 0
        ? `${formatCount(stats.activeMonth)} moved in the last month (${share}%), with ${plural(stats.commitsYear, "commit")} across the library this year.`
        : "None has moved in the last month.",
    );
  }
  return parts.join(" ");
}

export function Overview({
  repos,
  roots,
  counts,
  now,
  scanning,
  lastScanAt,
  hasRoots,
  onSelectView,
  onSelectRepo,
  onFilterLanguage,
  onFilterFramework,
  onAddRoot,
  onRescan,
  onFetchAll,
  fetching,
  cloneField,
}: {
  repos: RepoSummary[];
  roots: string[];
  counts: Record<SmartViewId, number>;
  now: number;
  scanning: boolean;
  lastScanAt: number | null;
  hasRoots: boolean;
  onSelectView: (view: ViewId) => void;
  onSelectRepo: (id: string) => void;
  onFilterLanguage: (language: string) => void;
  onFilterFramework: (framework: string) => void;
  onAddRoot: () => void;
  onRescan: () => void;
  onFetchAll: () => void;
  fetching: boolean;
  /** The clone box shown under the heading. */
  cloneField?: ReactNode;
}) {
  const stats = useMemo(() => libraryStats(repos, now), [repos, now]);
  const [pulseExpanded, setPulseExpanded] = useState(false);
  const pulseAll = useMemo(() => pulseRows(repos, now, PULSE_MAX), [repos, now]);
  const pulse = pulseExpanded ? pulseAll : pulseAll.slice(0, PULSE_ROWS);
  const byId = useMemo(() => new Map(repos.map((repo) => [repo.id, repo])), [repos]);
  const attentionExamples = useMemo(() => {
    const examples = new Map<SmartViewId, RepoSummary[]>();
    for (const item of ATTENTION) {
      const view = SMART_VIEW_BY_ID.get(item.id);
      if (!view) continue;
      examples.set(
        item.id,
        repos
          .filter((repo) => view.test(repo, now))
          .sort((left, right) => right.lastModified - left.lastModified)
          .slice(0, 4),
      );
    }
    return examples;
  }, [repos, now]);
  const rootCounts = useMemo(
    () =>
      roots.map((root) => ({
        name: baseName(root),
        path: root,
        count: repos.filter((repo) => isWithinRoot(repo.path, root)).length,
      })),
    [repos, roots],
  );

  if (!hasRoots) {
    return (
      <main className="overview-pane">
        <div className="pane-header" data-tauri-drag-region />
        <EmptyState
          icon={FolderPlus}
          title="Make sense of a folder full of repositories"
          description="Add the folder where you keep your projects. Staring finds every Git repository inside and shows what each one is, how active it is, and what needs your attention."
          action={
            <Button variant="primary" icon={FolderPlus} onClick={onAddRoot} shortcut="⌘O">
              Add folder
            </Button>
          }
        />
      </main>
    );
  }

  const maxAge = Math.max(1, ...stats.ages.map((entry) => entry.count));

  return (
    <main className="overview-pane">
      <header className="pane-header overview-header" data-tauri-drag-region>
        <span className="overview-eyebrow" data-tauri-drag-region>
          {scanning ? (
            <>
              <Spinner size={11} /> Scanning…
            </>
          ) : lastScanAt ? (
            `Scanned ${timeAgo(lastScanAt)}`
          ) : null}
        </span>
        <div className="overview-actions">
          <Button icon={RefreshCw} onClick={onFetchAll} busy={fetching} disabled={fetching} title="Fetch every repository with a remote, so behind counts are current. Working trees are untouched.">
            Fetch all
          </Button>
          <Button onClick={onRescan} disabled={scanning}>
            Rescan
          </Button>
        </div>
      </header>
      <div className="overview-scroll">
        <section className="overview-hero">
          <h1>Your library</h1>
          <p className="overview-lede">{narrative(stats, roots.length)}</p>
        </section>
        {cloneField}

        <section className="stat-row">
          <Tile label="Repositories" value={stats.total} detail={plural(stats.activeYear, "active this year", "active this year")} onClick={() => onSelectView("all")} delay={0} />
          <Tile label="Active this month" value={stats.activeMonth} detail="commits in 30 days" onClick={() => onSelectView("recent")} delay={40} />
          {stats.mine > 0 && (
            <Tile label="Yours" value={stats.mine} detail="with your commits" onClick={() => onSelectView("mine")} delay={80} />
          )}
          <Tile
            label="Uncommitted"
            value={counts.uncommitted}
            detail="changed or untracked files"
            tone={counts.uncommitted > 0 ? "warn" : undefined}
            onClick={() => onSelectView("uncommitted")}
            delay={120}
          />
          <Tile
            label="Not backed up"
            value={stats.noRemote}
            detail="no remote configured"
            tone={stats.noRemote > 0 ? "muted" : undefined}
            onClick={() => onSelectView("noRemote")}
            delay={160}
          />
        </section>

        <section className="panel pulse-panel">
          <header className="panel-header">
            <div>
              <h2>Pulse</h2>
              <p>Commits per week over the last year, across the library and for the most recently active repositories.</p>
            </div>
            <span className="panel-figure">
              <strong>
                {formatCount(stats.commitsYear)}
                {stats.partial > 0 ? "+" : ""}
              </strong>{" "}
              commits
            </span>
          </header>
          <ActivityChart weeks={stats.weekly} endWeek={stats.endWeek} height={64} label="Library commits per week" />
          {pulse.length > 0 ? (
            <PulseHeatmap
              rows={pulse.map((row) => ({
                id: row.repo.id,
                label: row.repo.name,
                weeks: row.weeks,
                total: row.total,
                uncounted: row.uncounted,
              }))}
              endWeek={stats.endWeek}
              onSelect={onSelectRepo}
            />
          ) : (
            <p className="faint">No commits in the last year.</p>
          )}
          {pulseAll.length > PULSE_ROWS && (
            <button type="button" className="card-link pulse-more" onClick={() => setPulseExpanded(!pulseExpanded)}>
              {pulseExpanded ? "Show fewer" : `Show ${formatCount(pulseAll.length - PULSE_ROWS)} more active repositories`}
            </button>
          )}
        </section>

        <div className="panel-grid">
          <section className="panel">
            <header className="panel-header">
              <h2>Needs attention</h2>
            </header>
            <ul className="attention-list">
              {ATTENTION.map((item) => {
                const count = counts[item.id];
                const examples = attentionExamples.get(item.id) ?? [];
                return (
                  <li key={item.id} className={cx(count === 0 && "clear")}>
                    <button type="button" className="attention-row" onClick={() => onSelectView(item.id)}>
                      <span className={cx("attention-icon", count > 0 && `tone-${item.tone}`)}>
                        <item.icon size={14} strokeWidth={2} />
                      </span>
                      <span className="attention-text">
                        <strong>{formatCount(count)}</strong> {item.verb}
                      </span>
                    </button>
                    {examples.length > 0 && (
                      <span className="attention-examples">
                        {examples.map((repo) => (
                          <button key={repo.id} type="button" className="chip" onClick={() => onSelectRepo(repo.id)}>
                            {repo.name}
                          </button>
                        ))}
                        {count > examples.length && <span className="faint">+{formatCount(count - examples.length)}</span>}
                      </span>
                    )}
                  </li>
                );
              })}
            </ul>
          </section>

          <section className="panel">
            <header className="panel-header">
              <h2>Last activity</h2>
            </header>
            <div className="age-bars">
              {stats.ages.map(({ bucket, count }) => (
                <div key={bucket.id} className="age-bar">
                  <span className="age-label">{bucket.label}</span>
                  <span className="age-track">
                    <span
                      className={cx("age-fill", `age-${bucket.id}`)}
                      style={{ width: `${(count / maxAge) * 100}%` }}
                    />
                  </span>
                  <span className="age-count">{formatCount(count)}</span>
                </div>
              ))}
            </div>
            <p className="panel-footnote">
              {AGE_BUCKETS[0] && stats.total > 0
                ? `${Math.round(((stats.total - stats.activeYear) / stats.total) * 100)}% have had no commits in over a year.`
                : ""}
            </p>
          </section>

          <section className="panel">
            <header className="panel-header">
              <h2>Languages</h2>
              <span className="faint">primary language</span>
            </header>
            <CountBars items={stats.languages} onSelect={onFilterLanguage} limit={8} />
          </section>

          {stats.frameworks.length > 0 && (
            <section className="panel">
              <header className="panel-header">
                <h2>Built with</h2>
                <span className="faint">from manifests</span>
              </header>
              <CountBars items={stats.frameworks} onSelect={onFilterFramework} limit={8} />
            </section>
          )}

          {roots.length > 1 && (
            <section className="panel">
              <header className="panel-header">
                <h2>Folders</h2>
              </header>
              <CountBars items={rootCounts} limit={10} />
              <p className="panel-footnote mono">{roots.map(displayPath).join(" · ")}</p>
            </section>
          )}

          <section className="panel">
            <header className="panel-header">
              <h2>Most recent</h2>
            </header>
            <ul className="recent-list">
              {[...repos]
                .sort((left, right) => right.lastModified - left.lastModified)
                .slice(0, 8)
                .map((repo) => (
                  <li key={repo.id}>
                    <button type="button" onClick={() => onSelectRepo(repo.id)}>
                      <span className="recent-name">{repo.name}</span>
                      <span className="recent-message">{repo.lastCommit?.message ?? ""}</span>
                      <span className="faint">{timeAgo(repo.lastModified)}</span>
                    </button>
                  </li>
                ))}
            </ul>
          </section>
        </div>
        {byId.size === 0 && !scanning && <p className="faint">No repositories found in the active folders.</p>}
      </div>
    </main>
  );
}
