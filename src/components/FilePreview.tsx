import { useEffect, useState } from "react";
import { ExternalLink } from "lucide-react";
import { api } from "../api";
import type { FileContent } from "../types";
import { Modal, Spinner } from "./ui";

export function FilePreview({ path, onClose }: { path: string; onClose: () => void }) {
  const [file, setFile] = useState<FileContent | null>(null);
  const [error, setError] = useState<string | null>(null);
  const name = path.split("/").pop() || path;

  useEffect(() => {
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
  }, [path]);

  return (
    <Modal title={name} onClose={onClose} width={860}>
      <div className="file-preview-toolbar">
        <span title={path}>{path}</span>
        <button type="button" className="secondary-button" onClick={() => api.openPath(path)}>
          <ExternalLink size={13} /> Open
        </button>
      </div>
      {error && <div className="error-banner">{error}</div>}
      {!file && !error && (
        <div className="tree-loading">
          <Spinner size={15} /> Loading file…
        </div>
      )}
      {file?.isBinary && <div className="file-notice">Binary file preview is not available.</div>}
      {file && !file.isBinary && (
        <>
          {file.truncated && (
            <div className="file-notice">Showing the first 512 KB of this file.</div>
          )}
          <pre className="file-preview-content">
            <code>{file.content}</code>
          </pre>
        </>
      )}
    </Modal>
  );
}
