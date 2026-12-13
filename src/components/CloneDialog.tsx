import { useEffect, useMemo, useState } from "react";
import { listen } from "@tauri-apps/api/event";
import { open } from "@tauri-apps/plugin-dialog";
import { Download, FolderOpen } from "lucide-react";
import { api } from "../api";
import type { CloneProgress, CloneReport } from "../types";
import { Modal, Spinner } from "./ui";

export function CloneDialog({
  roots,
  defaultRoot,
  onClose,
  onCloned,
  onNotify,
}: {
  roots: string[];
  defaultRoot: string | null;
  onClose: () => void;
  onCloned: (root: string) => Promise<void>;
  onNotify: (message: string, kind?: "info" | "error") => void;
}) {
  const rootOptions = useMemo(() => Array.from(new Set(roots)), [roots]);
  const [destination, setDestination] = useState(
    defaultRoot ?? rootOptions[0] ?? "",
  );
  const [sourceText, setSourceText] = useState("");
  const [cloning, setCloning] = useState(false);
  const [progress, setProgress] = useState<CloneProgress | null>(null);
  const [report, setReport] = useState<CloneReport | null>(null);
  const [error, setError] = useState<string | null>(null);
  const sources = useMemo(
    () =>
      sourceText
        .split(/\r?\n/)
        .map((source) => source.trim())
        .filter(Boolean),
    [sourceText],
  );

  useEffect(() => {
    const unlisten = listen<CloneProgress>("clone-progress", (event) => {
      setProgress(event.payload);
    });
    return () => {
      unlisten.then((stop) => stop());
    };
  }, []);

  async function browse() {
    try {
      const selected = await open({
        directory: true,
        multiple: false,
        defaultPath: destination || undefined,
      });
      if (typeof selected === "string") setDestination(selected);
    } catch (reason) {
      onNotify(String(reason), "error");
    }
  }

  async function clone() {
    if (!destination || sources.length === 0) return;
    setCloning(true);
    setError(null);
    setReport(null);
    setProgress(null);
    try {
      const result = await api.cloneRepositories(destination, sources);
      setReport(result);
      if (result.cloned > 0) {
        await onCloned(destination);
        onNotify(
          `Cloned ${result.cloned} ${result.cloned === 1 ? "repository" : "repositories"}.`,
        );
      }
      if (result.failed > 0) {
        setError(`${result.failed} clone ${result.failed === 1 ? "operation" : "operations"} failed.`);
      }
    } catch (reason) {
      setError(String(reason));
    } finally {
      setCloning(false);
      setProgress(null);
    }
  }

  return (
    <Modal title="Clone repositories" onClose={onClose} width={680}>
      <div className="settings-section">
        <h3>
          <Download size={15} /> Repositories
        </h3>
        <p className="settings-help">
          Paste one repository per line. GitHub <code>owner/repository</code> shorthand, HTTPS,
          SSH, and other Git URLs are supported. Clones run one at a time and use your existing Git
          credentials. Existing folders are never overwritten.
        </p>
        <textarea
          className="clone-input"
          value={sourceText}
          onChange={(event) => setSourceText(event.currentTarget.value)}
          placeholder={"openai/codex\nhttps://github.com/tauri-apps/tauri.git\ngit@github.com:owner/repository.git"}
          rows={7}
          spellCheck={false}
          autoFocus
        />
        <div className="field-hint">
          {sources.length} {sources.length === 1 ? "repository" : "repositories"} queued
        </div>
      </div>

      <div className="settings-section">
        <h3>
          <FolderOpen size={15} /> Destination
        </h3>
        <div className="destination-row">
          <select
            value={destination}
            onChange={(event) => setDestination(event.currentTarget.value)}
            disabled={cloning}
          >
            {!destination && <option value="">Choose a folder…</option>}
            {destination && !rootOptions.includes(destination) && (
              <option value={destination}>{destination}</option>
            )}
            {rootOptions.map((root) => (
              <option key={root} value={root}>
                {root}
              </option>
            ))}
          </select>
          <button
            type="button"
            className="secondary-button"
            onClick={() => void browse()}
            disabled={cloning}
          >
            Browse…
          </button>
        </div>
        <p className="settings-help destination-help">
          Each repository is cloned into a new subfolder named after the repository.
        </p>
      </div>

      {cloning && (
        <div className="clone-progress">
          <Spinner size={14} />
          <span>
            {progress
              ? `Cloning ${Math.min(progress.done + 1, progress.total)}/${progress.total} · ${progress.current}`
              : "Preparing clones…"}
          </span>
        </div>
      )}
      {error && <div className="error-banner">{error}</div>}
      {report && (
        <div className="clone-results">
          {report.results.map((result, index) => (
            <div key={`${result.source}-${index}`} className={`clone-result ${result.state}`}>
              <div>
                <strong>{result.name ?? result.source}</strong>
                <span>{result.state}</span>
              </div>
              <p>{result.message}</p>
              {result.path && <code title={result.path}>{result.path}</code>}
            </div>
          ))}
        </div>
      )}

      <div className="modal-footer">
        <button type="button" className="secondary-button" onClick={onClose} disabled={cloning}>
          {report ? "Close" : "Cancel"}
        </button>
        <button
          type="button"
          className="primary-button"
          onClick={() => void clone()}
          disabled={cloning || !destination || sources.length === 0}
        >
          {cloning ? <Spinner size={14} /> : <Download size={14} />}
          {cloning
            ? "Cloning…"
            : `Clone ${sources.length || ""} ${sources.length === 1 ? "repository" : "repositories"}`}
        </button>
      </div>
    </Modal>
  );
}
