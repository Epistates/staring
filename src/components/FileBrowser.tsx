import { useEffect, useMemo, useState } from "react";
import {
  ChevronRight,
  File,
  FileCode,
  FileImage,
  FileText,
  Folder,
  FolderOpen,
  MousePointerClick,
} from "lucide-react";
import { api } from "../api";
import { formatBytes } from "../format";
import type { MarkdownContext } from "../markdown";
import { baseName, dirName } from "../paths";
import type { FileContent, FileEntry } from "../types";
import { ReadmeView } from "./ReadmeView";
import { EmptyState, IconButton, Spinner, cx } from "./ui";

const IMAGE_EXTENSIONS = new Set(["png", "jpg", "jpeg", "gif", "svg", "webp", "ico", "avif", "bmp"]);
const MARKDOWN_EXTENSIONS = new Set(["md", "markdown", "mdx", "mdown"]);

function extensionOf(path: string): string {
  const name = baseName(path);
  const index = name.lastIndexOf(".");
  return index > 0 ? name.slice(index + 1).toLowerCase() : "";
}

function iconFor(entry: FileEntry, expanded: boolean) {
  if (entry.isDir) return expanded ? FolderOpen : Folder;
  const extension = entry.extension ?? "";
  if (IMAGE_EXTENSIONS.has(extension)) return FileImage;
  if (MARKDOWN_EXTENSIONS.has(extension) || extension === "txt") return FileText;
  if (extension) return FileCode;
  return File;
}

function TreeNode({
  entry,
  depth,
  selected,
  onSelect,
}: {
  entry: FileEntry;
  depth: number;
  selected: string | null;
  onSelect: (path: string) => void;
}) {
  const [expanded, setExpanded] = useState(false);
  const [children, setChildren] = useState<FileEntry[] | null>(null);
  const [loading, setLoading] = useState(false);

  async function toggle() {
    if (!entry.isDir) {
      onSelect(entry.path);
      return;
    }
    if (!expanded && children === null) {
      setLoading(true);
      try {
        setChildren(await api.listDirectory(entry.path));
      } catch {
        setChildren([]);
      } finally {
        setLoading(false);
      }
    }
    setExpanded((value) => !value);
  }

  const Icon = iconFor(entry, expanded);
  return (
    <>
      <button
        type="button"
        className={cx("tree-row", selected === entry.path && "selected")}
        style={{ paddingLeft: 8 + depth * 14 }}
        onClick={toggle}
        title={entry.name}
      >
        <ChevronRight
          size={12}
          strokeWidth={2}
          className={cx("tree-chevron", entry.isDir && "visible", expanded && "open")}
        />
        <Icon size={14} strokeWidth={1.6} className={entry.isDir ? "tree-folder" : "tree-file"} />
        <span className="tree-name">{entry.name}</span>
        {loading && <Spinner size={11} />}
      </button>
      {expanded &&
        children?.map((child) => (
          <TreeNode key={child.path} entry={child} depth={depth + 1} selected={selected} onSelect={onSelect} />
        ))}
      {expanded && children?.length === 0 && (
        <div className="tree-empty" style={{ paddingLeft: 36 + depth * 14 }}>
          Empty
        </div>
      )}
    </>
  );
}

/** Renders a file: Markdown as a document, images inline, text with line numbers. */
export function FileView({
  path,
  localFileUrl,
  onOpenUrl,
  onLocalLink,
}: {
  path: string;
  localFileUrl: (path: string) => string;
  onOpenUrl: (url: string) => void;
  onLocalLink?: (path: string) => void;
}) {
  const extension = extensionOf(path);
  const isImage = IMAGE_EXTENSIONS.has(extension);
  const [file, setFile] = useState<FileContent | null>(null);
  const [error, setError] = useState<string | null>(null);
  const context = useMemo<MarkdownContext>(
    () => ({ kind: "local", baseDir: dirName(path), toFileUrl: localFileUrl }),
    [path, localFileUrl],
  );

  useEffect(() => {
    if (isImage) return;
    let cancelled = false;
    setFile(null);
    setError(null);
    api
      .readTextFile(path)
      .then((result) => {
        if (!cancelled) setFile(result);
      })
      .catch((reason) => {
        if (!cancelled) setError(String(reason));
      });
    return () => {
      cancelled = true;
    };
  }, [path, isImage]);

  if (isImage) {
    return (
      <div className="file-view image">
        <img src={localFileUrl(path)} alt={baseName(path)} />
      </div>
    );
  }
  if (error) return <div className="file-view notice">{error}</div>;
  if (!file) {
    return (
      <div className="file-view notice">
        <Spinner size={14} />
      </div>
    );
  }
  if (file.isBinary) return <div className="file-view notice">Binary file; no preview.</div>;
  if (MARKDOWN_EXTENSIONS.has(extension)) {
    return (
      <div className="file-view markdown">
        <ReadmeView markdown={file.content} context={context} onExternalLink={onOpenUrl} onLocalLink={onLocalLink} />
      </div>
    );
  }
  const lines = file.content.split("\n");
  if (lines.length > 1 && lines[lines.length - 1] === "") lines.pop();
  return (
    <div className="file-view code">
      {file.truncated && <div className="file-truncated">Showing the first 512 KB.</div>}
      <pre>
        <code>
          {lines.map((line, index) => (
            <span className="code-line" key={index}>
              <span className="line-number">{index + 1}</span>
              {line || " "}
              {"\n"}
            </span>
          ))}
        </code>
      </pre>
    </div>
  );
}

export function FileBrowser({
  rootPath,
  localFileUrl,
  onOpenUrl,
}: {
  rootPath: string;
  localFileUrl: (path: string) => string;
  onOpenUrl: (url: string) => void;
}) {
  const [entries, setEntries] = useState<FileEntry[] | null>(null);
  const [selected, setSelected] = useState<string | null>(null);
  const [size, setSize] = useState<number | null>(null);

  useEffect(() => {
    let cancelled = false;
    setEntries(null);
    setSelected(null);
    api
      .listDirectory(rootPath)
      .then((result) => {
        if (cancelled) return;
        setEntries(result);
        const readme = result.find((entry) => !entry.isDir && /^readme(\.|$)/i.test(entry.name));
        if (readme) {
          setSelected(readme.path);
          setSize(readme.size);
        }
      })
      .catch(() => {
        if (!cancelled) setEntries([]);
      });
    return () => {
      cancelled = true;
    };
  }, [rootPath]);

  function select(path: string) {
    setSelected(path);
    setSize(null);
  }

  return (
    <div className="file-browser">
      <div className="file-tree" role="tree">
        {entries === null ? (
          <div className="tree-empty">
            <Spinner size={13} />
          </div>
        ) : entries.length === 0 ? (
          <div className="tree-empty">No files.</div>
        ) : (
          entries.map((entry) => (
            <TreeNode key={entry.path} entry={entry} depth={0} selected={selected} onSelect={select} />
          ))
        )}
      </div>
      <div className="file-preview-pane">
        {selected ? (
          <>
            <div className="file-preview-header">
              <span className="mono" title={selected}>
                {selected.startsWith(`${rootPath}/`) ? selected.slice(rootPath.length + 1) : selected}
              </span>
              {size !== null && <span className="faint">{formatBytes(size)}</span>}
              <IconButton icon={FileCode} label="Open with default app" size={13} onClick={() => api.openPath(selected)} />
            </div>
            <FileView path={selected} localFileUrl={localFileUrl} onOpenUrl={onOpenUrl} onLocalLink={select} />
          </>
        ) : (
          <EmptyState icon={MousePointerClick} compact title="Choose a file" description="Pick a file in the tree to preview it." />
        )}
      </div>
    </div>
  );
}
