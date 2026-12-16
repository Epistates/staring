import { useEffect, useState } from "react";
import { Check, ExternalLink, Eye, EyeOff, Trash2 } from "lucide-react";
import { api } from "../api";
import { formatDate } from "../format";
import { PLATFORM, withShortcut } from "../platform";
import type { AppChoice, Density, GitHubUser, InstalledApps, Settings, SettingsPatch } from "../types";
import { Button, Modal } from "./ui";

function Field({
  label,
  help,
  htmlFor,
  children,
}: {
  label: string;
  help?: React.ReactNode;
  htmlFor?: string;
  children: React.ReactNode;
}) {
  return (
    <div className="field">
      <label className="field-label" htmlFor={htmlFor}>
        {label}
      </label>
      <div className="field-control">
        {children}
        {help && <p className="field-help">{help}</p>}
      </div>
    </div>
  );
}

const OTHER = "\u0000other";

const CUSTOM_HELP =
  PLATFORM === "macos"
    ? "The application's name, as in the Applications folder."
    : "A command. Staring runs it in the repository folder and adds the folder as the last argument.";

/**
 * Chooses an installed editor or terminal, or names another one: an
 * application on macOS, a command elsewhere.
 */
function AppPicker({
  id,
  kind,
  choices,
  value,
  onChange,
  example,
}: {
  id: string;
  kind: string;
  choices: AppChoice[] | undefined;
  value: string;
  onChange: (value: string) => void;
  /** An example for the field's placeholder: an app name on macOS, a command elsewhere. */
  example: { macos: string; other: string };
}) {
  const [otherChosen, setOtherChosen] = useState(false);
  const loaded = choices !== undefined;
  const known = !value || (choices ?? []).some((choice) => choice.id === value);
  const other = otherChosen || (loaded && !known);
  return (
    <>
      <select
        id={id}
        value={other ? OTHER : value}
        onChange={(event) => {
          const next = event.currentTarget.value;
          setOtherChosen(next === OTHER);
          onChange(next === OTHER ? "" : next);
        }}
      >
        <option value="">Automatic</option>
        {!loaded && value && <option value={value}>{value}</option>}
        {(choices ?? []).map((choice) => (
          <option key={choice.id} value={choice.id}>
            {choice.label}
          </option>
        ))}
        <option value={OTHER}>Other…</option>
      </select>
      {other && (
        <>
          <div className="input-group">
            <input
              type="text"
              aria-label={PLATFORM === "macos" ? `${kind} application` : `${kind} command`}
              value={value}
              onChange={(event) => onChange(event.currentTarget.value)}
              placeholder={PLATFORM === "macos" ? example.macos : example.other}
              spellCheck={false}
              autoCapitalize="off"
              autoCorrect="off"
            />
          </div>
          <p className="field-help">{CUSTOM_HELP}</p>
        </>
      )}
    </>
  );
}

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
  const [keepFetched, setKeepFetched] = useState(settings.keepFetched);
  const [editor, setEditor] = useState(settings.editor ?? "");
  const [terminal, setTerminal] = useState(settings.terminal ?? "");
  const [density, setDensity] = useState<Density>(settings.density === "compact" ? "compact" : "comfortable");
  const [apps, setApps] = useState<InstalledApps | null>(null);

  useEffect(() => {
    api
      .detectApps()
      .then(setApps)
      .catch(() => setApps({ editors: [], terminals: [] }));
  }, []);

  async function save() {
    setSaving(true);
    setError(null);
    try {
      const nextToken = token.trim() || null;
      const tokenChanged = (settings.githubToken ?? null) !== nextToken;
      const patch: SettingsPatch = {
        keepSynced,
        syncIntervalHours,
        keepFetched,
        editor: editor.trim() || null,
        terminal: terminal.trim() || null,
        density,
      };
      if (tokenChanged) patch.githubToken = nextToken;
      const next = await api.updateSettings(patch);
      onSaved(next);
      onNotify(
        tokenChanged ? (nextToken ? "GitHub token saved." : "GitHub token removed.") : "Settings saved.",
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
      setUser(await api.githubValidateToken(token.trim()));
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
        setUser(null);
        onNotify("Found a token from the GitHub CLI.");
      } else {
        onNotify("No GitHub CLI token found. Run `gh auth login` first.", "error");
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
    <Modal
      title="Settings"
      onClose={onClose}
      width={640}
      className="settings-modal"
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button variant="primary" onClick={() => void save()} busy={saving} disabled={saving}>
            Save
          </Button>
        </>
      }
    >
      <section className="settings-section">
        <h3>Apps</h3>
        <Field
          label="Editor"
          htmlFor="settings-editor"
          help={apps && apps.editors.length === 0 ? "No known editors found." : `${withShortcut("Used by Open in Editor", "⌘E")}.`}
        >
          <AppPicker
            id="settings-editor"
            choices={apps?.editors}
            value={editor}
            onChange={setEditor}
            kind="Editor"
            example={{ macos: "MacVim", other: "emacs" }}
          />
        </Field>
        <Field label="Terminal" htmlFor="settings-terminal" help={`${withShortcut("Used by Open in Terminal", "⌘T")}.`}>
          <AppPicker
            id="settings-terminal"
            choices={apps?.terminals}
            value={terminal}
            onChange={setTerminal}
            kind="Terminal"
            example={{ macos: "Rio", other: "alacritty --working-directory" }}
          />
        </Field>
        <Field label="List density">
          <div className="segmented" role="radiogroup" aria-label="List density">
            {(["comfortable", "compact"] as const).map((value) => (
              <button
                key={value}
                type="button"
                role="radio"
                aria-checked={density === value}
                className={density === value ? "active" : undefined}
                onClick={() => setDensity(value)}
              >
                {value === "comfortable" ? "Comfortable" : "Compact"}
              </button>
            ))}
          </div>
        </Field>
      </section>

      <section className="settings-section">
        <h3>GitHub</h3>
        <Field
          label="Access token"
          htmlFor="github-token"
          help={
            <>
              Enables Stars, descriptions and star counts for your repositories, and higher API limits. Stored
              only in Staring's data folder.{" "}
              <button type="button" className="link-button" onClick={() => onOpenUrl("https://github.com/settings/tokens")}>
                Create a token <ExternalLink size={11} />
              </button>
            </>
          }
        >
          <div className="input-group">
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
              className="input-addon"
              onClick={() => setShowToken((show) => !show)}
              aria-label={showToken ? "Hide token" : "Show token"}
            >
              {showToken ? <EyeOff size={14} /> : <Eye size={14} />}
            </button>
          </div>
          <div className="field-actions">
            <Button onClick={() => void detect()} busy={detecting} disabled={detecting}>
              Use GitHub CLI token
            </Button>
            <Button icon={Check} onClick={() => void validate()} busy={validating} disabled={!token.trim() || validating}>
              Test
            </Button>
            {user && (
              <span className="field-success">
                <Check size={13} /> Connected as <strong>{user.login}</strong>
              </span>
            )}
          </div>
        </Field>
        <Field
          label="Cache"
          help="Metadata is cached for 12 hours, stars for 30 minutes and READMEs for 24 hours. Cached data is used when offline."
        >
          <div className="field-actions">
            <Button icon={Trash2} variant="danger" onClick={() => void clearCache()} disabled={cleared}>
              {cleared ? "Cache cleared" : "Clear GitHub cache"}
            </Button>
          </div>
        </Field>
      </section>

      <section className="settings-section">
        <h3>Sync</h3>
        <Field
          label="Keep fetched"
          help="While Staring is open, quietly fetch one repository at a time, about one a minute, starting with the one fetched longest ago. Nothing in your working copies changes; it only keeps “to pull” counts current. Git fetches don’t count against GitHub’s API rate limit."
        >
          <label className="switch-row">
            <input type="checkbox" checked={keepFetched} onChange={(event) => setKeepFetched(event.currentTarget.checked)} />
            <span>Fetch in the background</span>
          </label>
        </Field>
        <Field
          label="Keep synced"
          help="While Staring is open, fast-forward clean branches from their upstream. Repositories with uncommitted changes to tracked files (untracked files are fine), conflicts, a detached HEAD, diverged history or no upstream are skipped. Staring never resets, rebases, merges or pushes."
        >
          <label className="switch-row">
            <input type="checkbox" checked={keepSynced} onChange={(event) => setKeepSynced(event.currentTarget.checked)} />
            <span>Pull automatically</span>
            <select
              aria-label="Sync frequency"
              value={syncIntervalHours}
              onChange={(event) => setSyncIntervalHours(Number(event.currentTarget.value))}
              disabled={!keepSynced}
            >
              <option value={6}>every 6 hours</option>
              <option value={12}>every 12 hours</option>
              <option value={24}>daily</option>
              <option value={168}>weekly</option>
            </select>
          </label>
          {(settings.lastAutoSyncAt || settings.lastGitSyncAt) && (
            <p className="field-help">
              {settings.lastGitSyncAt ? `Last pull ${formatDate(settings.lastGitSyncAt)}. ` : ""}
              {settings.lastAutoSyncAt ? `Last automatic pull ${formatDate(settings.lastAutoSyncAt)}.` : ""}
            </p>
          )}
        </Field>
      </section>

      {error && <div className="error-banner">{error}</div>}
    </Modal>
  );
}
