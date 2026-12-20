import { useImperativeHandle, useLayoutEffect, useRef, useState, type Ref } from "react";
import {
  AlertCircle,
  Check,
  Clock,
  Download,
  Search,
  Command,
  Package,
  FolderOpen,
  FolderPlus,
  X,
} from "lucide-react";
import { chooseDirectory } from "../api";
import { cloneInput, cloneSources, type CloneJob } from "../clone";
import { baseName, displayPath } from "../paths";
import { formatShortcut, PLATFORM } from "../platform";
import { useCommandPalette, type PaletteCommand } from "./CommandPalette";
import type { RepoSummary } from "../types";
import { IconButton, Menu, ProgressBar, Spinner, cx, type MenuEntry } from "./ui";

export interface UniversalBarHandle {
  clear: () => void;
  search: () => void;
  clone: (source?: string) => void;
  dependencies: () => void;
}

const RETURN = PLATFORM === "macos" ? "Return" : "Enter";

const STATE_LABEL: Record<CloneJob["state"], string> = {
  queued: "Waiting",
  cloning: "Cloning",
  cloned: "Cloned",
  skipped: "Already here",
  failed: "Failed",
};

export function UniversalBar({
  ref,
  query,
  onQuery,
  stars,
  searching,
  onMove,
  dependencyQuery,
  onDependencyQuery,
  commands,
  repos,
  paletteOpen,
  onPalette,
  onSelectRepo,
  roots,
  defaultRoot,
  onClone,
  onNotify,
}: {
  ref: Ref<UniversalBarHandle>;
  query: string;
  onQuery: (value: string) => void;
  stars: boolean;
  searching: boolean;
  onMove: (delta: number) => void;
  dependencyQuery: string | null;
  onDependencyQuery: (value: string | null) => void;
  commands: PaletteCommand[];
  repos: RepoSummary[];
  paletteOpen: boolean;
  onPalette: (open: boolean) => void;
  onSelectRepo: (repo: RepoSummary) => void;
  roots: string[];
  defaultRoot: string | null;
  onClone: (root: string, sources: string[]) => void;
  onNotify: (message: string, kind?: "info" | "error") => void;
}) {
  const [draft, setDraft] = useState<string | null>(null);
  const [command, setCommand] = useState("");
  const [menu, setMenu] = useState<{ x: number; y: number } | null>(null);
  const [chosenRoot, setChosenRoot] = useState<string | null>(null);
  const input = useRef<HTMLTextAreaElement>(null);
  const destination = chosenRoot ?? defaultRoot;
  const dependencies = dependencyQuery !== null;
  const text = paletteOpen ? command : (draft ?? dependencyQuery ?? query);
  const cloning = !paletteOpen && (draft !== null || (!dependencies && cloneInput(text) === "shorthand"));
  const palette = useCommandPalette({
    query: command,
    commands,
    repos,
    onSelectRepo,
    onClose: () => onPalette(false),
  });

  useLayoutEffect(() => {
    if (paletteOpen) input.current?.focus();
    else setCommand("");
  }, [paletteOpen]);

  function search() {
    onPalette(false);
    setDraft(null);
    onDependencyQuery(null);
    input.current?.focus();
    requestAnimationFrame(() => input.current?.select());
  }

  useImperativeHandle(ref, () => ({
    clear,
    search,
    clone(source = "") {
      setDraft(source);
      input.current?.focus();
    },
    dependencies() {
      setDraft(null);
      onDependencyQuery(dependencyQuery ?? "");
      input.current?.focus();
    },
  }));

  function change(value: string) {
    if (paletteOpen) setCommand(value.replace(/[\r\n]+/g, " "));
    else if (draft !== null) setDraft(value || null);
    else if (dependencies) onDependencyQuery(value.replace(/[\r\n]+/g, " "));
    else if (cloneInput(value) === "clone") {
      onQuery("");
      setDraft(value);
    } else onQuery(value.replace(/[\r\n]+/g, " "));
  }

  function clear() {
    if (paletteOpen) onPalette(false);
    else if (draft !== null) setDraft(null);
    else if (dependencies) onDependencyQuery(null);
    else if (query) onQuery("");
    else input.current?.blur();
  }

  async function clone(keepOpen: boolean) {
    const sources = cloneSources(text);
    if (sources.length === 0) {
      if (!keepOpen) input.current?.blur();
      return;
    }
    let root = destination;
    if (!root) {
      try {
        root = await chooseDirectory();
      } catch (reason) {
        onNotify(String(reason), "error");
        return;
      }
      if (!root) return;
      setChosenRoot(root);
    }
    onClone(root, sources);
    if (draft === null) onQuery("");
    setDraft(keepOpen ? "" : null);
    if (keepOpen) input.current?.focus();
    else input.current?.blur();
  }

  async function browse() {
    try {
      const selected = await chooseDirectory(destination ?? undefined);
      if (selected) setChosenRoot(selected);
    } catch (reason) {
      onNotify(String(reason), "error");
    }
    input.current?.focus();
  }

  const rootOptions = Array.from(new Set([...(destination ? [destination] : []), ...roots]));
  const menuEntries: MenuEntry[] = [
    { heading: "Clone into" },
    ...rootOptions.map((root) => ({
      id: root,
      label: displayPath(root),
      icon: FolderOpen,
      checked: root === destination,
      onSelect: () => {
        setChosenRoot(root);
        input.current?.focus();
      },
    })),
    ...(rootOptions.length > 0 ? (["separator"] as const) : []),
    { id: "choose", label: "Choose folder…", icon: FolderPlus, onSelect: () => void browse() },
  ];

  const Icon = paletteOpen ? Command : draft !== null ? Download : dependencies ? Package : Search;
  const placeholder = paletteOpen
    ? "Jump to a repository or run a command"
    : draft !== null
      ? "One owner/repo or Git URL per line"
      : dependencies
        ? "Filter dependencies"
        : `Search ${stars ? "stars" : "repositories"} or owners, or paste a Git URL`;

  return (
    <header className="universal-bar" data-tauri-drag-region>
      <div className="bar-content">
        <div className={cx("search-field", !paletteOpen && draft !== null && "has-draft")}>
          <Icon className="bar-icon" size={17} aria-hidden />
          <div className="bar-editor" data-value={!paletteOpen && draft !== null ? draft : undefined}>
            <textarea
              ref={input}
              rows={1}
              wrap={!paletteOpen && draft !== null ? "soft" : "off"}
              value={text}
              spellCheck={false}
              autoCapitalize="off"
              autoCorrect="off"
              placeholder={placeholder}
              aria-label={placeholder}
              aria-controls={paletteOpen ? "commands" : undefined}
              aria-activedescendant={paletteOpen ? palette.activeId : undefined}
              onChange={(event) => change(event.currentTarget.value)}
              onBlur={() => {
                if (paletteOpen) onPalette(false);
              }}
              onKeyDown={(event) => {
                if (event.nativeEvent.isComposing) return;
                if (paletteOpen) return palette.onKeyDown(event);
                if (event.key === "Escape") {
                  event.preventDefault();
                  event.stopPropagation();
                  clear();
                } else if (event.key === "Enter") {
                  event.preventDefault();
                  if (draft !== null || (cloning && event.shiftKey)) void clone(event.shiftKey);
                  else event.currentTarget.blur();
                } else if (draft === null && !dependencies && ["ArrowDown", "ArrowUp"].includes(event.key)) {
                  event.preventDefault();
                  onMove(event.key === "ArrowDown" ? 1 : -1);
                }
              }}
            />
          </div>
          <div className="bar-actions">
            {searching && !paletteOpen && !dependencies && draft === null && <Spinner size={12} />}
            {text || draft !== null || dependencies || paletteOpen ? (
              <button
                className="search-clear"
                aria-label="Clear or exit"
                onMouseDown={(e) => e.preventDefault()}
                onClick={clear}
              >
                <X size={13} />
              </button>
            ) : (
              <kbd>/</kbd>
            )}
            {!paletteOpen && (!dependencies || draft !== null) && (
              <button
                className={cx("bar-action", cloning && "ready")}
                disabled={draft !== null && !text.trim()}
                onClick={() => {
                  if (cloning) void clone(false);
                  else {
                    setDraft("");
                    input.current?.focus();
                  }
                }}
              >
                <Download size={13} /> Clone
              </button>
            )}
            <button
              className="bar-action"
              aria-label="Command palette"
              aria-expanded={paletteOpen}
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => onPalette(!paletteOpen)}
            >
              {formatShortcut("⌘K")}
            </button>
          </div>
        </div>
        {paletteOpen && palette.panel}
        {cloning && (
          <div className="clone-hint">
            <span>
              {draft === null ? `${RETURN} to search` : `${RETURN} to clone`} · Shift-{RETURN} to clone and keep
              open
            </span>
            <button
              type="button"
              className="clone-destination"
              title={destination ? `Clone into ${displayPath(destination)}` : "Choose where to clone"}
              // Keep the field focused, and so open, while the menu is up.
              onMouseDown={(event) => event.preventDefault()}
              onClick={(event) => {
                const rect = event.currentTarget.getBoundingClientRect();
                setMenu(menu ? null : { x: rect.left, y: rect.bottom + 4 });
              }}
            >
              into {destination ? baseName(destination) : "…"}
            </button>
          </div>
        )}
      </div>
      {menu && <Menu x={menu.x} y={menu.y} entries={menuEntries} onClose={() => setMenu(null)} />}
    </header>
  );
}

export function CloneJobs({
  jobs,
  onDismiss,
  onShow,
}: {
  jobs: CloneJob[];
  onDismiss: (id: string) => void;
  onShow: (path: string) => void;
}) {
  if (!jobs.length) return null;
  return (
    <ul className="clone-jobs" aria-label="Clones">
      {jobs.map((job) => (
        <CloneJobRow key={job.id} job={job} onDismiss={onDismiss} onShow={onShow} />
      ))}
    </ul>
  );
}

function CloneJobRow({
  job,
  onDismiss,
  onShow,
}: {
  job: CloneJob;
  onDismiss: (id: string) => void;
  onShow: (path: string) => void;
}) {
  const percent = job.fraction === null ? null : Math.round(job.fraction * 100);
  const status = job.state === "cloning" && percent !== null ? `${percent}%` : STATE_LABEL[job.state];
  const showable = (job.state === "cloned" || job.state === "skipped") && job.path;
  const title = [job.source, job.phase, job.message].filter(Boolean).join("\n");
  const body = (
    <>
      <span className="clone-job-icon" aria-hidden>
        {job.state === "cloning" ? (
          <Spinner size={12} />
        ) : job.state === "queued" ? (
          <Clock size={12} strokeWidth={1.75} />
        ) : job.state === "failed" ? (
          <AlertCircle size={12} strokeWidth={1.75} />
        ) : (
          <Check size={12} strokeWidth={2} />
        )}
      </span>
      <span className="clone-job-name">{job.name}</span>
      <span className="clone-job-status">{status}</span>
    </>
  );
  return (
    <li className={cx("clone-job", `state-${job.state}`)} title={title}>
      <div className="clone-job-line">
        {showable ? (
          <button type="button" className="clone-job-main" onClick={() => onShow(job.path!)}>
            {body}
          </button>
        ) : (
          <div className="clone-job-main">{body}</div>
        )}
        {job.state !== "cloning" && (
          <IconButton
            icon={X}
            size={11}
            className="clone-job-dismiss"
            label={job.state === "queued" ? "Remove from queue" : "Dismiss"}
            onClick={() => onDismiss(job.id)}
          />
        )}
      </div>
      {job.state === "cloning" && <ProgressBar value={percent ?? 0} total={percent === null ? 0 : 100} />}
      {job.state === "failed" && job.message && <p className="clone-job-message">{job.message}</p>}
    </li>
  );
}
