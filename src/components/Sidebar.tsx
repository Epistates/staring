import {
  Check,
  Download,
  FolderGit2,
  FolderOpen,
  RefreshCw,
  Search,
  Settings,
  Star,
  Tag,
  Telescope,
  X,
} from "lucide-react";
import { MODES } from "../modes";
import type {
  Grouping,
  ModeId,
  Settings as AppSettings,
  SortKey,
  StatusFilter,
} from "../types";
import { IconButton, LanguageDot, Spinner } from "./ui";

interface LanguageFilter {
  name: string;
  color: string;
  count: number;
}

interface SidebarProps {
  mode: ModeId;
  setMode: (mode: ModeId) => void;
  settings: AppSettings;
  activeRoots: string[];
  rootCounts: Record<string, number>;
  scanning: boolean;
  scanStatus: string;
  onOpenDirectory: () => void;
  onToggleRoot: (root: string) => void;
  onOnlyRoot: (root: string) => void;
  onRemoveRoot: (root: string) => void;
  onClearRoots: () => void;
  onSelectAllRoots: () => void;
  onRescan: () => void;
  onClone: () => void;
  search: string;
  setSearch: (value: string) => void;
  searchRef: React.RefObject<HTMLInputElement | null>;
  grouping: Grouping;
  setGrouping: (grouping: Grouping) => void;
  sort: SortKey;
  setSort: (sort: SortKey) => void;
  statusFilter: StatusFilter;
  setStatusFilter: (status: StatusFilter) => void;
  languages: LanguageFilter[];
  languageFilter: string[];
  toggleLanguage: (language: string) => void;
  tags: string[];
  tagFilter: string[];
  toggleTag: (tag: string) => void;
  repoCount: number;
  onOpenSettings: () => void;
}

export function Sidebar({
  mode,
  setMode,
  settings,
  activeRoots,
  rootCounts,
  scanning,
  scanStatus,
  onOpenDirectory,
  onToggleRoot,
  onOnlyRoot,
  onRemoveRoot,
  onClearRoots,
  onSelectAllRoots,
  onRescan,
  onClone,
  search,
  setSearch,
  searchRef,
  grouping,
  setGrouping,
  sort,
  setSort,
  statusFilter,
  setStatusFilter,
  languages,
  languageFilter,
  toggleLanguage,
  tags,
  tagFilter,
  toggleTag,
  repoCount,
  onOpenSettings,
}: SidebarProps) {
  return (
    <aside className="sidebar">
      <div className="brand-row">
        <div className="brand">
          <Telescope size={20} />
          <span>Staring</span>
        </div>
        <IconButton icon={Settings} label="Settings" onClick={onOpenSettings} />
      </div>

      <div className="mode-switch">
        {MODES.map((definition) => {
          const Icon = definition.icon;
          return (
            <button
              key={definition.id}
              type="button"
              className={`mode-button ${mode === definition.id ? "active" : ""}`}
              onClick={() => setMode(definition.id)}
              title={definition.description}
            >
              <Icon size={15} />
              {definition.label}
            </button>
          );
        })}
      </div>

      {mode === "library" && (
        <div className="source-picker">
          <button
            type="button"
            className="open-folder-button"
            onClick={onOpenDirectory}
            disabled={scanning}
            title="Open a folder (⌘O)"
          >
            <FolderOpen size={16} />
            <span>Open folder</span>
          </button>
          <div className="source-actions">
            <IconButton icon={Download} label="Clone repositories" onClick={onClone} />
            <IconButton
              icon={RefreshCw}
              label="Rescan active folders"
              onClick={onRescan}
              disabled={activeRoots.length === 0 || scanning}
            />
          </div>
        </div>
      )}
      {mode === "library" && scanning && (
        <div className="scan-status">
          <Spinner size={13} />
          <span>{scanStatus || "Scanning…"}</span>
        </div>
      )}

      <div className="search-box">
        <Search size={15} />
        <input
          ref={searchRef}
          value={search}
          onChange={(event) => setSearch(event.currentTarget.value)}
          placeholder={mode === "library" ? "Search repositories…" : "Search starred…"}
          spellCheck={false}
        />
        {search ? (
          <button type="button" onClick={() => setSearch("")} aria-label="Clear search">
            <X size={14} />
          </button>
        ) : (
          <kbd>⌘K</kbd>
        )}
      </div>

      {mode === "library" && (
        <div className="sidebar-scroll">
          <div className="filter-group">
            <div className="filter-label folder-label">
              <span>Folders</span>
              {settings.recentRoots.length > 0 && (
                <span className="folder-label-actions">
                  <button
                    type="button"
                    onClick={onSelectAllRoots}
                    disabled={scanning}
                    title="Activate every remembered folder"
                  >
                    All
                  </button>
                  <button
                    type="button"
                    onClick={onClearRoots}
                    disabled={scanning}
                    title="Forget all remembered folders"
                  >
                    Clear
                  </button>
                </span>
              )}
            </div>
            {settings.recentRoots.length === 0 ? (
              <p className="folder-empty">Opened folders are remembered here.</p>
            ) : (
              <div className="folder-list">
                {settings.recentRoots.map((recent) => {
                  const active = activeRoots.includes(recent);
                  const name = recent.split(/[\\/]/).filter(Boolean).pop() ?? recent;
                  const soleActive = activeRoots.length === 1 && activeRoots[0] === recent;
                  return (
                    <div
                      key={recent}
                      className={`folder-row ${active ? "active" : ""}`}
                      title={recent}
                    >
                      <button
                        type="button"
                        className="folder-toggle"
                        onClick={() => onToggleRoot(recent)}
                        disabled={scanning}
                      >
                        <span className={`folder-check ${active ? "checked" : ""}`}>
                          {active && <Check size={10} />}
                        </span>
                        <FolderGit2 size={13} />
                        <span className="folder-name">{name}</span>
                        {active && (
                          <span className="folder-count">{rootCounts[recent] ?? 0}</span>
                        )}
                      </button>
                      {!soleActive && (
                        <button
                          type="button"
                          className="folder-only"
                          onClick={() => onOnlyRoot(recent)}
                          disabled={scanning}
                        >
                          Only
                        </button>
                      )}
                      <button
                        type="button"
                        className="folder-remove"
                        onClick={() => onRemoveRoot(recent)}
                        disabled={scanning}
                        aria-label={`Remove ${name}`}
                        title="Remove from remembered folders"
                      >
                        <X size={12} />
                      </button>
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          <div className="filter-group">
            <div className="filter-label">Group</div>
            <div className="select-row">
              <select value={grouping} onChange={(event) => setGrouping(event.currentTarget.value as Grouping)}>
                <option value="none">None</option>
                <option value="language">Language</option>
                <option value="root">Source folder</option>
                <option value="folder">Folder</option>
                <option value="tag">Tag</option>
              </select>
              <select value={sort} onChange={(event) => setSort(event.currentTarget.value as SortKey)}>
                <option value="name">Name</option>
                <option value="activity">Recent activity</option>
                <option value="stars">Stars</option>
                <option value="language">Language</option>
              </select>
            </div>
          </div>

          <div className="filter-group">
            <div className="filter-label">Repository status</div>
            <select
              className="status-filter-select"
              value={statusFilter}
              onChange={(event) => setStatusFilter(event.currentTarget.value as StatusFilter)}
            >
              <option value="all">All repositories</option>
              <option value="attention">Needs attention</option>
              <option value="behind">Behind upstream</option>
              <option value="ahead">Ahead of upstream</option>
              <option value="dirty">Local changes</option>
              <option value="no-upstream">No upstream</option>
            </select>
          </div>

          {languages.length > 0 && (
            <div className="filter-group">
              <div className="filter-label">Languages</div>
              <div className="chip-list">
                {languages.map((language) => (
                  <button
                    key={language.name}
                    type="button"
                    className={`filter-chip ${languageFilter.includes(language.name) ? "active" : ""}`}
                    onClick={() => toggleLanguage(language.name)}
                  >
                    <LanguageDot color={language.color} size={8} />
                    {language.name}
                    <span>{language.count}</span>
                  </button>
                ))}
              </div>
            </div>
          )}

          {tags.length > 0 && (
            <div className="filter-group">
              <div className="filter-label">
                <Tag size={11} /> Tags
              </div>
              <div className="chip-list">
                {tags.map((tag) => (
                  <button
                    key={tag}
                    type="button"
                    className={`filter-chip ${tagFilter.includes(tag) ? "active" : ""}`}
                    onClick={() => toggleTag(tag)}
                  >
                    {tag}
                  </button>
                ))}
              </div>
            </div>
          )}
        </div>
      )}

      {mode === "stars" && (
        <div className="sidebar-scroll">
          <div className="stars-sidebar-note">
            <Star size={15} />
            <p>
              Your starred repositories are cached locally so you can browse them offline.
              {!settings.githubToken && " Add a token in Settings to get started."}
            </p>
          </div>
        </div>
      )}

      <div className="sidebar-footer">
        {mode === "library" ? `${repoCount} repositories` : "GitHub Stars"}
      </div>
    </aside>
  );
}
