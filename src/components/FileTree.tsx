import { useEffect, useState } from "react";
import {
  ChevronDown,
  ChevronRight,
  File,
  FileCode,
  FileText,
  Folder,
  FolderOpen,
  Image,
} from "lucide-react";
import { api } from "../api";
import { formatBytes } from "../format";
import type { FileEntry } from "../types";
import { Spinner } from "./ui";

function fileIcon(entry: FileEntry) {
  if (entry.isDir) return null;
  const extension = entry.extension ?? "";
  if (["png", "jpg", "jpeg", "gif", "svg", "webp", "ico"].includes(extension)) return Image;
  if (["md", "markdown", "txt", "rst"].includes(extension)) return FileText;
  if (extension) return FileCode;
  return File;
}

function TreeNode({
  entry,
  depth,
  onPreview,
}: {
  entry: FileEntry;
  depth: number;
  onPreview: (path: string) => void;
}) {
  const [expanded, setExpanded] = useState(false);
  const [children, setChildren] = useState<FileEntry[] | null>(null);
  const [loading, setLoading] = useState(false);

  async function toggle() {
    if (!entry.isDir) {
      onPreview(entry.path);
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

  const Icon = entry.isDir ? (expanded ? FolderOpen : Folder) : fileIcon(entry);

  return (
    <div>
      <button
        type="button"
        className="tree-row"
        style={{ paddingLeft: 10 + depth * 14 }}
        onClick={toggle}
        title={entry.path}
      >
        {entry.isDir ? (
          expanded ? (
            <ChevronDown size={13} className="tree-chevron" />
          ) : (
            <ChevronRight size={13} className="tree-chevron" />
          )
        ) : (
          <span className="tree-chevron" />
        )}
        {Icon && <Icon size={14} className={entry.isDir ? "folder-icon" : "file-icon"} />}
        <span className="tree-name">{entry.name}</span>
        {!entry.isDir && entry.size > 0 && (
          <span className="tree-size">{formatBytes(entry.size)}</span>
        )}
        {loading && <Spinner size={12} />}
      </button>
      {expanded && children && (
        <div>
          {children.map((child) => (
            <TreeNode key={child.path} entry={child} depth={depth + 1} onPreview={onPreview} />
          ))}
          {children.length === 0 && (
            <div className="tree-empty" style={{ paddingLeft: 34 + depth * 14 }}>
              Empty folder
            </div>
          )}
        </div>
      )}
    </div>
  );
}

export function FileTree({ rootPath, onPreview }: { rootPath: string; onPreview: (path: string) => void }) {
  const [entries, setEntries] = useState<FileEntry[] | null>(null);

  useEffect(() => {
    let cancelled = false;
    setEntries(null);
    api
      .listDirectory(rootPath)
      .then((result) => {
        if (!cancelled) setEntries(result);
      })
      .catch(() => {
        if (!cancelled) setEntries([]);
      });
    return () => {
      cancelled = true;
    };
  }, [rootPath]);

  if (entries === null) {
    return (
      <div className="tree-loading">
        <Spinner size={15} /> Loading files…
      </div>
    );
  }
  if (entries.length === 0) {
    return <div className="tree-empty">No files found.</div>;
  }
  return (
    <div className="file-tree">
      {entries.map((entry) => (
        <TreeNode key={entry.path} entry={entry} depth={0} onPreview={onPreview} />
      ))}
    </div>
  );
}
