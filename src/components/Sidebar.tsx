import { useState, type ReactNode } from "react";
import {
  AlertTriangle,
  Archive,
  ArrowDown,
  ArrowUp,
  CircleDot,
  CloudOff,
  Command,
  Download,
  Eye,
  FolderPlus,
  Folders,
  GitBranchPlus,
  Hourglass,
  Layers,
  LayoutDashboard,
  Plus,
  Settings,
  Sparkles,
  Star,
  Tag,
  Trash2,
  User,
  Users,
  X,
} from "lucide-react";
import type { LucideIcon } from "lucide-react";
import { formatCount, formatNumber } from "../format";
import type { CountedName, Facets, SmartViewId } from "../library";
import { baseName, displayPath } from "../paths";
import { revealLabel, withShortcut } from "../platform";
import { IconButton, LanguageDot, Menu, cx, type MenuEntry } from "./ui";

export type ViewId = SmartViewId | "overview" | "stars";

const VIEW_ICONS: Record<ViewId, LucideIcon> = {
  overview: LayoutDashboard,
  all: Layers,
  recent: Sparkles,
  mine: User,
  others: Users,
  dormant: Hourglass,
  uncommitted: CircleDot,
  unpushed: ArrowUp,
  stashed: Archive,
  behind: ArrowDown,
  noRemote: CloudOff,
  offTrack: GitBranchPlus,
  stars: Star,
};

const LIBRARY_VIEWS: { id: ViewId; label: string; hint: string }[] = [
  { id: "overview", label: "Overview", hint: "A summary of everything in the active folders" },
  { id: "all", label: "All repositories", hint: "Every repository in the active folders" },
  { id: "recent", label: "Recently active", hint: "Commits in the last 30 days" },
  { id: "mine", label: "Yours", hint: "Recent history includes commits by your Git identity" },
  { id: "others", label: "From others", hint: "No recent commits by your Git identity" },
  { id: "dormant", label: "Dormant", hint: "No commits in over a year" },
];

const ATTENTION_VIEWS: { id: ViewId; label: string; hint: string; tone: string }[] = [
  { id: "uncommitted", label: "Uncommitted", hint: "Changed or untracked files not yet committed", tone: "warn" },
  { id: "unpushed", label: "Unpushed", hint: "Commits that are not on the upstream branch", tone: "ahead" },
  { id: "stashed", label: "Stashed", hint: "Work saved in git stash", tone: "warn" },
  { id: "behind", label: "Behind", hint: "The upstream branch has commits to pull", tone: "behind" },
  { id: "noRemote", label: "No remote", hint: "Not backed up to any remote", tone: "muted" },
  { id: "offTrack", label: "Not tracking", hint: "Detached HEAD, or a branch without an upstream", tone: "muted" },
];

function NavItem({
  icon: Icon,
  label,
  count,
  active,
  onClick,
  title,
  tone,
  dim,
  trailing,
}: {
  icon: LucideIcon;
  label: string;
  count?: number | string;
  active: boolean;
  onClick: () => void;
  title?: string;
  tone?: string;
  dim?: boolean;
  trailing?: ReactNode;
}) {
  return (
    <button
      type="button"
      className={cx("nav-item", active && "active", dim && "dim", tone && `tone-${tone}`)}
      onClick={onClick}
      title={title}
      aria-current={active ? "page" : undefined}
    >
      <Icon size={15} strokeWidth={1.75} className="nav-icon" />
      <span className="nav-label">{label}</span>
      {trailing}
      {count !== undefined && <span className="nav-count">{count}</span>}
    </button>
  );
}

function Section({
  title,
  action,
  children,
  collapsible,
}: {
  title: string;
  action?: ReactNode;
  children: ReactNode;
  collapsible?: boolean;
}) {
  const storageKey = `staring.section.${title}`;
  const [open, setOpen] = useState(() => localStorage.getItem(storageKey) !== "closed");
  return (
    <section className="nav-section">
      <div className="nav-section-header">
        {collapsible ? (
          <button
            type="button"
            className="nav-section-title"
            onClick={() => {
              setOpen(!open);
              localStorage.setItem(storageKey, open ? "closed" : "open");
            }}
            aria-expanded={open}
          >
            {title}
          </button>
        ) : (
          <span className="nav-section-title">{title}</span>
        )}
        {action}
      </div>
      {open && children}
    </section>
  );
}

export interface SidebarProps {
  view: ViewId;
  onSelectView: (view: ViewId) => void;
  counts: Record<SmartViewId, number>;
  showOwnership: boolean;
  recentRoots: string[];
  activeRoots: string[];
  rootCounts: Record<string, number>;
  missingRoots: string[];
  onToggleRoot: (root: string) => void;
  onOnlyRoot: (root: string) => void;
  onForgetRoot: (root: string) => void;
  onRevealRoot: (root: string) => void;
  onAddRoot: () => void;
  onClone: () => void;
  languages: CountedName[];
  tags: CountedName[];
  facets: Facets;
  onToggleFacet: (kind: keyof Facets, value: string) => void;
  starsCount: number | null;
  onOpenSettings: () => void;
  onOpenPalette: () => void;
  status: ReactNode;
}

export function Sidebar(props: SidebarProps) {
  const {
    view,
    onSelectView,
    counts,
    showOwnership,
    recentRoots,
    activeRoots,
    rootCounts,
    missingRoots,
    languages,
    tags,
    facets,
    onToggleFacet,
  } = props;
  const [showAllLanguages, setShowAllLanguages] = useState(false);
  const [menu, setMenu] = useState<{ x: number; y: number; root: string } | null>(null);
  const visibleLanguages = showAllLanguages ? languages : languages.slice(0, 7);

  const rootMenu = (root: string): MenuEntry[] => [
    {
      id: "toggle",
      label: activeRoots.includes(root) ? "Hide from library" : "Show in library",
      icon: Eye,
      onSelect: () => props.onToggleRoot(root),
    },
    { id: "only", label: "Show only this folder", icon: Folders, onSelect: () => props.onOnlyRoot(root) },
    { id: "reveal", label: revealLabel(), icon: FolderPlus, onSelect: () => props.onRevealRoot(root) },
    "separator",
    { id: "forget", label: "Forget folder", icon: Trash2, danger: true, onSelect: () => props.onForgetRoot(root) },
  ];

  return (
    <aside className="sidebar">
      <div className="sidebar-titlebar" data-tauri-drag-region>
        <div className="sidebar-tools">
          <IconButton icon={Command} label={withShortcut("Command palette", "⌘K")} onClick={props.onOpenPalette} size={14} />
          <IconButton icon={Settings} label={withShortcut("Settings", "⌘,")} onClick={props.onOpenSettings} size={14} />
        </div>
      </div>
      <div className="brand" data-tauri-drag-region>
        <svg className="brand-mark" viewBox="0 0 24 24" aria-hidden>
          <path d="M12 1.5c.6 5.4 3.1 8 10.5 10.5C15.1 14.5 12.6 17.1 12 22.5 11.4 17.1 8.9 14.5 1.5 12 8.9 9.5 11.4 6.9 12 1.5Z" />
        </svg>
        <span>Staring</span>
      </div>

      <nav className="sidebar-scroll" aria-label="Library">
        <Section title="Library">
          {LIBRARY_VIEWS.filter((item) => showOwnership || (item.id !== "mine" && item.id !== "others")).map(
            (item) => (
              <NavItem
                key={item.id}
                icon={VIEW_ICONS[item.id]}
                label={item.label}
                title={item.hint}
                count={item.id === "overview" ? undefined : formatCount(counts[item.id as SmartViewId] ?? 0)}
                active={view === item.id}
                onClick={() => onSelectView(item.id)}
              />
            ),
          )}
        </Section>

        {props.recentRoots.length > 0 && (
        <Section title="Needs attention" collapsible>
          {ATTENTION_VIEWS.map((item) => {
            const count = counts[item.id as SmartViewId] ?? 0;
            return (
              <NavItem
                key={item.id}
                icon={VIEW_ICONS[item.id]}
                label={item.label}
                title={item.hint}
                count={formatCount(count)}
                tone={count > 0 ? item.tone : undefined}
                dim={count === 0}
                active={view === item.id}
                onClick={() => onSelectView(item.id)}
              />
            );
          })}
        </Section>
        )}

        <Section
          title="Folders"
          collapsible
          action={
            <span className="nav-section-actions">
              <IconButton icon={Download} label="Clone repositories…" onClick={props.onClone} size={13} />
              <IconButton icon={Plus} label={withShortcut("Add folder…", "⌘O")} onClick={props.onAddRoot} size={13} />
            </span>
          }
        >
          {recentRoots.length === 0 ? (
            <button type="button" className="nav-empty" onClick={props.onAddRoot}>
              Add a folder that contains repositories
            </button>
          ) : (
            recentRoots.map((root) => {
              const active = activeRoots.includes(root);
              const missing = missingRoots.includes(root);
              return (
                <div
                  key={root}
                  className={cx("folder-row", active && "active", missing && "missing")}
                  onContextMenu={(event) => {
                    event.preventDefault();
                    setMenu({ x: event.clientX, y: event.clientY, root });
                  }}
                >
                  <button
                    type="button"
                    className="folder-toggle"
                    onClick={() => props.onToggleRoot(root)}
                    title={`${displayPath(root)}${missing ? " (missing)" : ""}\nClick to ${active ? "hide" : "show"}. Right-click for more.`}
                    aria-pressed={active}
                  >
                    <span className={cx("check", active && "checked")} aria-hidden />
                    <span className="nav-label">{baseName(root)}</span>
                    {missing ? (
                      <AlertTriangle size={12} className="folder-missing" aria-label="Missing" />
                    ) : (
                      active && <span className="nav-count">{formatCount(rootCounts[root] ?? 0)}</span>
                    )}
                  </button>
                  <IconButton
                    icon={X}
                    size={12}
                    className="folder-forget"
                    label={`Forget ${baseName(root)}`}
                    onClick={() => props.onForgetRoot(root)}
                  />
                </div>
              );
            })
          )}
        </Section>

        {languages.length > 0 && (
          <Section title="Languages" collapsible>
            {visibleLanguages.map((language) => (
              <button
                key={language.name}
                type="button"
                className={cx("facet-item", facets.languages.includes(language.name) && "active")}
                onClick={() => onToggleFacet("languages", language.name)}
                aria-pressed={facets.languages.includes(language.name)}
              >
                <LanguageDot color={language.color ?? "#8b949e"} />
                <span className="nav-label">{language.name}</span>
                <span className="nav-count">{formatCount(language.count)}</span>
              </button>
            ))}
            {languages.length > 7 && (
              <button type="button" className="nav-more" onClick={() => setShowAllLanguages(!showAllLanguages)}>
                {showAllLanguages ? "Show fewer" : `Show all ${languages.length}`}
              </button>
            )}
          </Section>
        )}

        {tags.length > 0 && (
          <Section title="Tags" collapsible>
            {tags.map((tag) => (
              <button
                key={tag.name}
                type="button"
                className={cx("facet-item", facets.tags.includes(tag.name) && "active")}
                onClick={() => onToggleFacet("tags", tag.name)}
                aria-pressed={facets.tags.includes(tag.name)}
              >
                <Tag size={13} strokeWidth={1.75} className="nav-icon" />
                <span className="nav-label">{tag.name}</span>
                <span className="nav-count">{formatCount(tag.count)}</span>
              </button>
            ))}
          </Section>
        )}

        <Section title="GitHub">
          <NavItem
            icon={Star}
            label="Stars"
            title="Your starred repositories on GitHub"
            count={props.starsCount !== null ? formatNumber(props.starsCount) : undefined}
            active={view === "stars"}
            onClick={() => onSelectView("stars")}
          />
        </Section>
      </nav>

      <div className="sidebar-status">{props.status}</div>

      {menu && (
        <Menu x={menu.x} y={menu.y} entries={rootMenu(menu.root)} onClose={() => setMenu(null)} />
      )}
    </aside>
  );
}
