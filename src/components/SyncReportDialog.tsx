import { useMemo, useState } from "react";
import { AlertTriangle, ArrowDownToLine, Check, Copy, MinusCircle } from "lucide-react";
import type { GitSyncReport, GitSyncResult } from "../types";
import { Modal } from "./ui";

function resultIcon(result: GitSyncResult) {
  if (result.state === "updated") return <ArrowDownToLine size={14} />;
  if (result.state === "upToDate") return <Check size={14} />;
  if (result.state === "skipped") return <MinusCircle size={14} />;
  return <AlertTriangle size={14} />;
}

function stateLabel(result: GitSyncResult): string {
  if (result.state === "upToDate") return "Up to date";
  if (result.state === "updated") return "Updated";
  if (result.state === "skipped") return "Skipped";
  return "Failed";
}

export function SyncReportDialog({
  report,
  onClose,
  onNotify,
}: {
  report: GitSyncReport;
  onClose: () => void;
  onNotify: (message: string, kind?: "info" | "error") => void;
}) {
  const [issuesOnly, setIssuesOnly] = useState(false);
  const results = useMemo(
    () =>
      issuesOnly
        ? report.results.filter(
            (result) => result.state === "skipped" || result.state === "failed",
          )
        : report.results,
    [issuesOnly, report.results],
  );

  function copyReport() {
    const text = report.results
      .map((result) => `${result.state}\t${result.path}\t${result.message}`)
      .join("\n");
    navigator.clipboard
      .writeText(text)
      .then(() => onNotify("Sync report copied."))
      .catch((reason) => onNotify(String(reason), "error"));
  }

  return (
    <Modal title="Git sync report" onClose={onClose} width={720}>
      <div className="sync-summary">
        <span className="sync-count updated">{report.updated} updated</span>
        <span className="sync-count">{report.upToDate} up to date</span>
        <span className="sync-count warning">{report.skipped} skipped</span>
        <span className="sync-count danger">{report.failed} failed</span>
      </div>
      <div className="report-toolbar">
        <label>
          <input
            type="checkbox"
            checked={issuesOnly}
            onChange={(event) => setIssuesOnly(event.currentTarget.checked)}
          />
          Show only issues
        </label>
        <button type="button" className="secondary-button" onClick={copyReport}>
          <Copy size={13} /> Copy report
        </button>
      </div>
      <div className="sync-results">
        {results.length === 0 ? (
          <div className="report-empty">No issues in this sync.</div>
        ) : (
          results.map((result) => (
            <div key={result.path} className={`sync-result ${result.state}`}>
              <span className="sync-result-icon">{resultIcon(result)}</span>
              <div className="sync-result-body">
                <div className="sync-result-title">
                  <strong>{result.name}</strong>
                  <span>{stateLabel(result)}</span>
                </div>
                <div className="sync-result-message">{result.message}</div>
                <div className="sync-result-path" title={result.path}>
                  {result.path}
                </div>
              </div>
            </div>
          ))
        )}
      </div>
      <div className="modal-footer">
        <button type="button" className="primary-button" onClick={onClose}>
          Done
        </button>
      </div>
    </Modal>
  );
}
