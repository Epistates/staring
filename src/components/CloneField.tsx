import { useImperativeHandle, useLayoutEffect, useRef, useState, type Ref } from "react";
import { AlertCircle, Check, Clock, Download, FolderOpen, FolderPlus, X } from "lucide-react";
import { chooseDirectory } from "../api";
import { cloneSources, type CloneJob } from "../clone";
import { baseName, displayPath } from "../paths";
import { PLATFORM } from "../platform";
import { IconButton, Menu, ProgressBar, Spinner, cx, type MenuEntry } from "./ui";

export interface CloneFieldHandle {
  /** Opens the field, optionally filled in with `text`. */
  focus: (text?: string) => void;
}

const RETURN = PLATFORM === "macos" ? "Return" : "Enter";

const STATE_LABEL: Record<CloneJob["state"], string> = {
  queued: "Waiting",
  cloning: "Cloning",
  cloned: "Cloned",
  skipped: "Already here",
  failed: "Failed",
};

/**
 * The clone box at the top of the sidebar. At rest it is a faint line of text;
 * focused, it opens into a field that grows with every line typed or pasted.
 * Return clones everything in it, and Shift-Return clones what is there and
 * leaves the field open for the next one.
 */
export function CloneField({
  ref,
  variant = "compact",
  roots,
  defaultRoot,
  jobs = [],
  onClone,
  onDismiss,
  onShow,
  onNotify,
}: {
  ref?: Ref<CloneFieldHandle>;
  /** `compact` sits in the sidebar and opens into a wide floating panel; `wide` opens in place. */
  variant?: "compact" | "wide";
  roots: string[];
  defaultRoot: string | null;
  /** Clones to list under the field; leave out where another field already lists them. */
  jobs?: CloneJob[];
  onClone: (root: string, sources: string[]) => void;
  onDismiss: (id: string) => void;
  onShow: (path: string) => void;
  onNotify: (message: string, kind?: "info" | "error") => void;
}) {
  const [text, setText] = useState("");
  const [focused, setFocused] = useState(false);
  const [menu, setMenu] = useState<{ x: number; y: number } | null>(null);
  const [chosenRoot, setChosenRoot] = useState<string | null>(null);
  const input = useRef<HTMLTextAreaElement>(null);
  const destination = chosenRoot ?? defaultRoot;
  const expanded = focused || text !== "" || menu !== null;

  useImperativeHandle(ref, () => ({
    focus: (value?: string) => {
      if (value !== undefined) setText(value);
      input.current?.focus();
    },
  }));

  // Grow with the text: one quiet line at rest, every line once opened.
  useLayoutEffect(() => {
    const element = input.current;
    if (!element) return;
    element.style.height = "auto";
    if (expanded) element.style.height = `${element.scrollHeight}px`;
  }, [text, expanded]);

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
    setText("");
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

  return (
    <div className={cx("clone-field", variant, expanded && "expanded")}>
      <div className="clone-panel">
      <div className="clone-box">
        <Download size={13} strokeWidth={1.75} className="clone-icon" aria-hidden />
        <textarea
          ref={input}
          rows={1}
          value={text}
          spellCheck={false}
          autoCapitalize="off"
          autoCorrect="off"
          aria-label="Repositories to clone, one per line"
          placeholder={
            expanded
              ? "owner/repository, a GitHub link or any Git URL — one per line"
              : variant === "wide"
                ? "Clone repositories…"
                : "Clone a repository…"
          }
          onChange={(event) => setText(event.currentTarget.value)}
          onFocus={() => setFocused(true)}
          onBlur={() => setFocused(false)}
          onKeyDown={(event) => {
            if (event.key === "Enter" && !event.nativeEvent.isComposing) {
              event.preventDefault();
              void clone(event.shiftKey);
            } else if (event.key === "Escape") {
              event.preventDefault();
              event.stopPropagation();
              if (text) setText("");
              else event.currentTarget.blur();
            }
          }}
        />
      </div>
      {expanded && (
        <div className="clone-hint">
          <span>
            {RETURN} to clone · Shift-{RETURN} for another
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

      {jobs.length > 0 && (
        <ul className="clone-jobs" aria-label="Clones">
          {jobs.map((job) => (
            <CloneJobRow key={job.id} job={job} onDismiss={onDismiss} onShow={onShow} />
          ))}
        </ul>
      )}
    </div>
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
          <IconButton icon={X} size={11} className="clone-job-dismiss" label={job.state === "queued" ? "Remove from queue" : "Dismiss"}
            onClick={() => onDismiss(job.id)} />
        )}
      </div>
      {job.state === "cloning" && <ProgressBar value={percent ?? 0} total={percent === null ? 0 : 100} />}
      {job.state === "failed" && job.message && <p className="clone-job-message">{job.message}</p>}
    </li>
  );
}
