import { useMemo, useState } from "react";
import { AlertTriangle, ArrowDownToLine, Check, Copy, MinusCircle, Download } from "lucide-react";
import { formatCount } from "../format";
import type { GitSyncReport, GitSyncResult, GitSyncState } from "../types";
import { Button, Modal, cx } from "./ui";

const STATES: Record<GitSyncState, { label: string; icon: typeof Check; tone: string }> = {
  updated: { label: "Updated", icon: ArrowDownToLine, tone: "accent" },
  incoming: { label: "Behind", icon: Download, tone: "behind" },
  upToDate: { label: "Up to date", icon: Check, tone: "muted" },
  skipped: { label: "Skipped", icon: MinusCircle, tone: "warn" },
  failed: { label: "Failed", icon: AlertTriangle, tone: "danger" },
};

/** The backend prefixes messages with the repository name, which the row already shows. */
export function resultDetail(result: GitSyncResult): string {
  const prefix = `${result.name}: `;
  const detail = result.message.startsWith(prefix) ? result.message.slice(prefix.length) : result.message;
  return detail.charAt(0).toUpperCase() + detail.slice(1);
}

const ORDER: GitSyncState[] = ["failed", "skipped", "incoming", "updated", "upToDate"];

export function SyncReportDialog({
  report,
  onClose,
  onNotify,
  onSelectRepo,
  onPullIncoming,
}: {
  report: GitSyncReport;
  onClose: () => void;
  onNotify: (message: string, kind?: "info" | "error") => void;
  onSelectRepo: (path: string) => void;
  onPullIncoming?: (paths: string[]) => void;
}) {
  const [filter, setFilter] = useState<GitSyncState | "issues" | "all">(
    report.failed + report.skipped > 0 ? "issues" : "all",
  );
  const results = useMemo(() => {
    const filtered = report.results.filter((result) =>
      filter === "all"
        ? true
        : filter === "issues"
          ? result.state === "failed" || result.state === "skipped"
          : result.state === filter,
    );
    return filtered.sort(
      (left, right) => ORDER.indexOf(left.state) - ORDER.indexOf(right.state) || left.name.localeCompare(right.name),
    );
  }, [filter, report.results]);
  const incoming = report.results.filter((result) => result.state === "incoming").map((result) => result.path);

  function copyReport() {
    const text = report.results.map((result) => `${result.state}\t${result.path}\t${result.message}`).join("\n");
    navigator.clipboard
      .writeText(text)
      .then(() => onNotify("Report copied."))
      .catch((reason) => onNotify(String(reason), "error"));
  }

  const counts: { state: GitSyncState; count: number }[] = [
    { state: "updated", count: report.updated },
    { state: "incoming", count: report.incoming },
    { state: "upToDate", count: report.upToDate },
    { state: "skipped", count: report.skipped },
    { state: "failed", count: report.failed },
  ];

  return (
    <Modal
      title={report.operation === "fetch" ? "Fetch results" : "Pull results"}
      subtitle={`${formatCount(report.results.length)} repositories`}
      onClose={onClose}
      width={700}
      footer={
        <>
          <Button icon={Copy} variant="ghost" onClick={copyReport}>
            Copy report
          </Button>
          <span className="spacer" />
          {onPullIncoming && incoming.length > 0 && (
            <Button
              onClick={() => {
                onPullIncoming(incoming);
                onClose();
              }}
            >
              Pull {formatCount(incoming.length)} behind
            </Button>
          )}
          <Button variant="primary" onClick={onClose}>
            Done
          </Button>
        </>
      }
    >
      <div className="report-filters" role="tablist">
        <button type="button" className={cx("chip", filter === "all" && "active")} onClick={() => setFilter("all")}>
          All {formatCount(report.results.length)}
        </button>
        {report.failed + report.skipped > 0 && (
          <button type="button" className={cx("chip", filter === "issues" && "active")} onClick={() => setFilter("issues")}>
            Issues {formatCount(report.failed + report.skipped)}
          </button>
        )}
        {counts
          .filter((entry) => entry.count > 0)
          .map((entry) => (
            <button
              key={entry.state}
              type="button"
              className={cx("chip", `tone-${STATES[entry.state].tone}`, filter === entry.state && "active")}
              onClick={() => setFilter(entry.state)}
            >
              {STATES[entry.state].label} {formatCount(entry.count)}
            </button>
          ))}
      </div>
      <ul className="result-list">
        {results.length === 0 ? (
          <li className="result-empty">Nothing here.</li>
        ) : (
          results.map((result: GitSyncResult) => {
            const meta = STATES[result.state];
            return (
              <li key={result.path} className={cx("result-row", `tone-${meta.tone}`)} title={result.message}>
                <meta.icon size={14} className="result-icon" />
                <button
                  type="button"
                  className="result-name"
                  onClick={() => {
                    onSelectRepo(result.path);
                    onClose();
                  }}
                  title={result.path}
                >
                  {result.name}
                </button>
                <span className="result-state">{meta.label}</span>
                {result.state !== "upToDate" && <p>{resultDetail(result)}</p>}
              </li>
            );
          })
        )}
      </ul>
    </Modal>
  );
}
