import { useEffect, useMemo, useState } from "react";
import { Download } from "lucide-react";
import { api, chooseDirectory, onEvent } from "../api";
import { plural } from "../format";
import { displayPath } from "../paths";
import type { CloneReport, ProgressEvent } from "../types";
import { Button, Modal, ProgressBar, cx } from "./ui";

export function CloneDialog({
  roots,
  defaultRoot,
  initialSources = [],
  onClose,
  onCloned,
  onNotify,
}: {
  roots: string[];
  defaultRoot: string | null;
  initialSources?: string[];
  onClose: () => void;
  onCloned: (root: string, paths: string[]) => Promise<void>;
  onNotify: (message: string, kind?: "info" | "error") => void;
}) {
  const rootOptions = useMemo(() => Array.from(new Set(roots)), [roots]);
  const [destination, setDestination] = useState(defaultRoot ?? rootOptions[0] ?? "");
  const [sourceText, setSourceText] = useState(initialSources.join("\n"));
  const [cloning, setCloning] = useState(false);
  const [progress, setProgress] = useState<ProgressEvent | null>(null);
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

  useEffect(() => onEvent<ProgressEvent>("clone-progress", setProgress), []);

  async function browse() {
    try {
      const selected = await chooseDirectory(destination || undefined);
      if (selected) setDestination(selected);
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
        await onCloned(
          destination,
          result.results.flatMap((entry) => (entry.state === "cloned" && entry.path ? [entry.path] : [])),
        );
        onNotify(`Cloned ${plural(result.cloned, "repository", "repositories")}.`);
      }
      if (result.failed > 0) {
        setError(`${plural(result.failed, "clone")} failed. See the details below.`);
      }
    } catch (reason) {
      setError(String(reason));
    } finally {
      setCloning(false);
      setProgress(null);
    }
  }

  return (
    <Modal
      title="Clone repositories"
      subtitle="Uses your existing Git credentials. Existing folders are never overwritten."
      onClose={onClose}
      width={640}
      footer={
        <>
          <Button variant="ghost" onClick={onClose} disabled={cloning}>
            {report ? "Close" : "Cancel"}
          </Button>
          <Button
            variant="primary"
            icon={Download}
            busy={cloning}
            onClick={() => void clone()}
            disabled={cloning || !destination || sources.length === 0}
          >
            {cloning ? "Cloning…" : sources.length > 0 ? `Clone ${plural(sources.length, "repository", "repositories")}` : "Clone"}
          </Button>
        </>
      }
    >
      <div className="field stacked">
        <label className="field-label" htmlFor="clone-sources">
          Repositories, one per line
        </label>
        <textarea
          id="clone-sources"
          className="clone-input"
          value={sourceText}
          onChange={(event) => setSourceText(event.currentTarget.value)}
          placeholder={"owner/repository\nhttps://github.com/owner/repository\ngit@github.com:owner/repository.git"}
          rows={6}
          spellCheck={false}
          autoFocus
          disabled={cloning}
        />
        <p className="field-help">
          GitHub <code>owner/repository</code> shorthand, GitHub page links, HTTPS and SSH URLs all work.
        </p>
      </div>

      <div className="field stacked">
        <label className="field-label" htmlFor="clone-destination">
          Into
        </label>
        <div className="input-group">
          <select
            id="clone-destination"
            value={destination}
            onChange={(event) => setDestination(event.currentTarget.value)}
            disabled={cloning}
          >
            {!destination && <option value="">Choose a folder…</option>}
            {destination && !rootOptions.includes(destination) && (
              <option value={destination}>{displayPath(destination)}</option>
            )}
            {rootOptions.map((root) => (
              <option key={root} value={root}>
                {displayPath(root)}
              </option>
            ))}
          </select>
          <Button onClick={() => void browse()} disabled={cloning}>
            Choose…
          </Button>
        </div>
        <p className="field-help">Each repository goes into a new folder named after it.</p>
      </div>

      {cloning && (
        <div className="inline-progress">
          <span>
            {progress
              ? `Cloning ${Math.min(progress.done + 1, progress.total)} of ${progress.total}: ${progress.current}`
              : "Preparing…"}
          </span>
          {progress && <ProgressBar value={progress.done} total={progress.total} />}
        </div>
      )}
      {error && <div className="error-banner">{error}</div>}
      {report && (
        <ul className="result-list">
          {report.results.map((result, index) => (
            <li key={`${result.source}-${index}`} className={cx("result-row", `state-${result.state}`)}>
              <strong>{result.name ?? result.source}</strong>
              <span className="result-state">{result.state}</span>
              <p>{result.message}</p>
            </li>
          ))}
        </ul>
      )}
    </Modal>
  );
}
