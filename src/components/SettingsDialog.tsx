import { useState } from "react";
import {
  Check,
  ExternalLink,
  Eye,
  EyeOff,
  KeyRound,
  RefreshCw,
  Trash2,
} from "lucide-react";
import { api } from "../api";
import type { GitHubUser, Settings } from "../types";
import { Modal, Spinner } from "./ui";

export function SettingsDialog({
  settings,
  onClose,
  onSaved,
  onOpenUrl,
  onNotify,
  onCacheCleared,
}: {
  settings: Settings;
  onClose: () => void;
  onSaved: (settings: Settings) => void;
  onOpenUrl: (url: string) => void;
  onNotify: (message: string, kind?: "info" | "error") => void;
  onCacheCleared: () => void;
}) {
  const [token, setToken] = useState(settings.githubToken ?? "");
  const [showToken, setShowToken] = useState(false);
  const [saving, setSaving] = useState(false);
  const [validating, setValidating] = useState(false);
  const [user, setUser] = useState<GitHubUser | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [detecting, setDetecting] = useState(false);
  const [cleared, setCleared] = useState(false);
  const [keepSynced, setKeepSynced] = useState(settings.keepSynced);
  const [syncIntervalHours, setSyncIntervalHours] = useState(settings.syncIntervalHours);

  async function save() {
    setSaving(true);
    setError(null);
    try {
      const tokenChanged = (settings.githubToken ?? "") !== token.trim();
      const next = await api.saveSettings({
        ...settings,
        githubToken: token.trim() || null,
        keepSynced,
        syncIntervalHours,
      });
      onSaved(next);
      onNotify(
        tokenChanged
          ? next.githubToken
            ? "GitHub token saved."
            : "GitHub token removed."
          : "Settings saved.",
      );
      onClose();
    } catch (reason) {
      setError(String(reason));
    } finally {
      setSaving(false);
    }
  }

  async function validate() {
    if (!token.trim()) return;
    setValidating(true);
    setError(null);
    setUser(null);
    try {
      const result = await api.githubValidateToken(token.trim());
      setUser(result);
    } catch (reason) {
      setError(String(reason));
    } finally {
      setValidating(false);
    }
  }

  async function detect() {
    setDetecting(true);
    try {
      const detected = await api.detectGithubToken();
      if (detected) {
        setToken(detected);
        onNotify("Found a token from the GitHub CLI.");
      } else {
        onNotify("No GitHub CLI token found.", "error");
      }
    } catch (reason) {
      onNotify(String(reason), "error");
    } finally {
      setDetecting(false);
    }
  }

  async function clearCache() {
    try {
      await api.clearGithubCache();
      setCleared(true);
      onCacheCleared();
      onNotify("GitHub cache cleared.");
    } catch (reason) {
      onNotify(String(reason), "error");
    }
  }

  return (
    <Modal title="Settings" onClose={onClose} width={620}>
      <div className="settings-section">
        <h3>
          <KeyRound size={15} /> GitHub access
        </h3>
        <p className="settings-help">
          A personal access token enables starred repositories and higher API limits. It is stored
          locally in Staring's application data folder. For private repositories, use a token with
          repository read access.
        </p>
        <label className="token-label" htmlFor="github-token">
          Personal access token
        </label>
        <div className="token-row">
          <input
            id="github-token"
            type={showToken ? "text" : "password"}
            value={token}
            onChange={(event) => {
              setToken(event.currentTarget.value);
              setUser(null);
            }}
            placeholder="github_pat_…"
            spellCheck={false}
            autoComplete="off"
          />
          <button
            type="button"
            className="secondary-button"
            onClick={() => setShowToken((show) => !show)}
            title={showToken ? "Hide token" : "Show token"}
          >
            {showToken ? <EyeOff size={14} /> : <Eye size={14} />}
          </button>
        </div>
        <div className="settings-actions">
          <button type="button" className="secondary-button" onClick={detect} disabled={detecting}>
            {detecting ? <Spinner size={13} /> : null} Detect from gh CLI
          </button>
          <button
            type="button"
            className="secondary-button"
            onClick={validate}
            disabled={!token.trim() || validating}
          >
            {validating ? <Spinner size={13} /> : <Check size={14} />} Test
          </button>
          <button
            type="button"
            className="link-button"
            onClick={() => onOpenUrl("https://github.com/settings/tokens")}
          >
            Create a token <ExternalLink size={12} />
          </button>
        </div>
        {user && (
          <div className="validation-success">
            <Check size={14} /> Connected as <strong>{user.login}</strong>
            {user.name ? ` (${user.name})` : ""}
          </div>
        )}
        {error && <div className="error-banner">{error}</div>}
      </div>

      <div className="settings-section">
        <h3>Cache</h3>
        <p className="settings-help">
          Repository metadata is cached for 12 hours, starred repositories for 30 minutes, and
          READMEs for 24 hours. Expired data is still used when you are offline.
        </p>
        <button type="button" className="secondary-button danger" onClick={clearCache} disabled={cleared}>
          <Trash2 size={14} /> {cleared ? "Cache cleared" : "Clear GitHub cache"}
        </button>
      </div>

      <div className="settings-section">
        <h3>
          <RefreshCw size={15} /> Keep repositories synced
        </h3>
        <p className="settings-help">
          While Staring is open, periodically fast-forward clean local branches from their
          configured upstream. Dirty, conflicted, detached, diverged, and upstream-less repositories
          are skipped with a warning. Syncs never reset, rebase, merge, or push.
        </p>
        <label className="checkbox-row">
          <input
            type="checkbox"
            checked={keepSynced}
            onChange={(event) => setKeepSynced(event.currentTarget.checked)}
          />
          <span>
            <strong>Enable automatic Git sync</strong>
            <small>Also checks shortly after opening Staring.</small>
          </span>
        </label>
        <label className="token-label" htmlFor="sync-interval">
          Sync frequency
        </label>
        <select
          id="sync-interval"
          className="settings-select"
          value={syncIntervalHours}
          onChange={(event) => setSyncIntervalHours(Number(event.currentTarget.value))}
          disabled={!keepSynced}
        >
          <option value={6}>Every 6 hours</option>
          <option value={12}>Every 12 hours</option>
          <option value={24}>Daily</option>
          <option value={168}>Weekly</option>
        </select>
        {settings.lastAutoSyncAt && (
          <p className="settings-footnote">
            Last automatic sync: {new Date(settings.lastAutoSyncAt * 1000).toLocaleString()}
          </p>
        )}
      </div>

      <div className="modal-footer">
        <button type="button" className="secondary-button" onClick={onClose}>
          Cancel
        </button>
        <button type="button" className="primary-button" onClick={save} disabled={saving}>
          {saving ? <Spinner size={14} /> : null} Save
        </button>
      </div>
    </Modal>
  );
}
