import { useEffect, useMemo, useRef, useState } from "react";
import { FolderGit2 } from "lucide-react";
import type { LucideIcon } from "lucide-react";
import { timeAgo } from "../format";
import { highlightText, RepoName } from "../highlight";
import { formatShortcut } from "../platform";
import { rankItems, repoIdentityFields } from "../search";
import type { RepoSummary } from "../types";
import { LanguageDot, cx } from "./ui";
import { languageColor } from "../format";

export interface PaletteCommand {
  id: string;
  label: string;
  section: string;
  icon?: LucideIcon;
  shortcut?: string;
  keywords?: string;
  disabled?: boolean;
  run: () => void;
}

type Entry =
  | { kind: "repo"; key: string; repo: RepoSummary }
  | { kind: "command"; key: string; command: PaletteCommand };

export function useCommandPalette({
  query,
  commands,
  repos,
  onSelectRepo,
  onClose,
}: {
  query: string;
  commands: PaletteCommand[];
  repos: RepoSummary[];
  onSelectRepo: (repo: RepoSummary) => void;
  onClose: () => void;
}) {
  const [active, setActive] = useState(0);
  const listRef = useRef<HTMLDivElement>(null);
  const entries = useMemo<Entry[]>(() => {
    if (!commands.length) return [];
    const available = commands.filter((command) => !command.disabled);
    const trimmed = query.trim();
    if (!trimmed) {
      const recent = [...repos].sort((left, right) => right.lastModified - left.lastModified).slice(0, 5);
      return [
        ...recent.map((repo) => ({ kind: "repo" as const, key: `repo:${repo.id}`, repo })),
        ...available.map((command) => ({ kind: "command" as const, key: `command:${command.id}`, command })),
      ];
    }
    const rankedRepos = rankItems(repos, trimmed, (repo) => [
      { text: repo.name, weight: 4 },
      { text: repo.relativePath, weight: 2 },
      ...repoIdentityFields(repo),
      { text: repo.description ?? repo.summary ?? "", weight: 0.6 },
    ]).slice(0, 8);
    const rankedCommands = rankItems(available, trimmed, (command) => [
      { text: command.label, weight: 3 },
      { text: command.section, weight: 1 },
      { text: command.keywords ?? "", weight: 1 },
    ]).slice(0, 12);
    const repoEntries = rankedRepos.map((repo) => ({ kind: "repo" as const, key: `repo:${repo.id}`, repo }));
    const commandEntries = rankedCommands.map((command) => ({
      kind: "command" as const,
      key: `command:${command.id}`,
      command,
    }));
    // Put whichever kind matched the query best first.
    const commandFirst =
      rankedCommands.length > 0 &&
      (rankedRepos.length === 0 || rankedCommands[0].label.toLowerCase().startsWith(trimmed.toLowerCase()));
    return commandFirst ? [...commandEntries, ...repoEntries] : [...repoEntries, ...commandEntries];
  }, [commands, query, repos]);

  const open = commands.length > 0;
  useEffect(() => setActive(0), [query, open]);
  useEffect(() => {
    listRef.current?.querySelector<HTMLElement>(`[data-index="${active}"]`)?.scrollIntoView({ block: "nearest" });
  }, [active, query]);

  function run(entry: Entry | undefined) {
    if (!entry) return;
    onClose();
    if (entry.kind === "repo") onSelectRepo(entry.repo);
    else entry.command.run();
  }

  function onKeyDown(event: React.KeyboardEvent) {
    if (event.key === "ArrowDown" || (event.ctrlKey && event.key === "n")) {
      event.preventDefault();
      setActive((index) => Math.max(0, Math.min(entries.length - 1, index + 1)));
    } else if (event.key === "ArrowUp" || (event.ctrlKey && event.key === "p")) {
      event.preventDefault();
      setActive((index) => Math.max(0, index - 1));
    } else if (event.key === "Enter") {
      event.preventDefault();
      run(entries[active]);
    } else if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      onClose();
    }
  }

  let previousSection = "";
  return {
    onKeyDown,
    activeId: entries[active] ? `palette-${active}` : undefined,
    panel: (
      <div className="palette" onMouseDown={(event) => event.preventDefault()}>
        <div id="commands" className="palette-list" ref={listRef} role="listbox">
          {entries.length === 0 && <div className="palette-empty">No matches</div>}
          {entries.map((entry, index) => {
            const section = entry.kind === "repo" ? (query.trim() ? "Repositories" : "Recently active") : entry.command.section;
            const header = section !== previousSection ? section : null;
            previousSection = section;
            return (
              <div key={entry.key}>
                {header && <div className="palette-section">{header}</div>}
                <button
                  type="button"
                  id={`palette-${index}`}
                  data-index={index}
                  tabIndex={-1}
                  role="option"
                  aria-selected={index === active}
                  className={cx("palette-item", index === active && "active")}
                  onMouseMove={() => setActive(index)}
                  onClick={() => run(entry)}
                >
                  {entry.kind === "repo" ? (
                    <>
                      <span className="palette-icon">
                        {entry.repo.primaryLanguage ? (
                          <LanguageDot color={languageColor(entry.repo.primaryLanguage)} size={8} />
                        ) : (
                          <FolderGit2 size={15} strokeWidth={1.75} />
                        )}
                      </span>
                      <span className="palette-label"><RepoName owner={entry.repo.remote?.owner} name={entry.repo.name} query={query} /></span>
                      <span className="palette-detail">{entry.repo.relativePath !== entry.repo.name ? entry.repo.relativePath : entry.repo.description ?? entry.repo.summary ?? ""}</span>
                      <span className="palette-meta">{timeAgo(entry.repo.lastModified)}</span>
                    </>
                  ) : (
                    <>
                      <span className="palette-icon">
                        {entry.command.icon && <entry.command.icon size={15} strokeWidth={1.75} />}
                      </span>
                      <span className="palette-label">{highlightText(entry.command.label, query)}</span>
                      <span className="palette-detail" />
                      {entry.command.shortcut && <span className="palette-meta kbd-group">{formatShortcut(entry.command.shortcut)}</span>}
                    </>
                  )}
                </button>
              </div>
            );
          })}
        </div>
        <footer className="palette-footer">
          <span>
            <kbd>↑</kbd>
            <kbd>↓</kbd> to move
          </span>
          <span>
            <kbd>↵</kbd> to open
          </span>
          <span>
            <kbd>esc</kbd> to close
          </span>
        </footer>
      </div>
    ),
  };
}
