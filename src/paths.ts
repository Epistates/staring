/**
 * Path helpers for the paths the backend reports: POSIX paths on macOS and
 * Linux, and drive (`C:\work`) or UNC (`\\server\share`) paths on Windows.
 * Comparisons normalize separators to `/`; results that become paths again
 * keep the separator style of their input.
 */

export function normalizePath(path: string): string {
  return path.replace(/\\/g, "/").replace(/\/+$/, "") || "/";
}

/** The separator a path uses: `\` for Windows paths written that way, otherwise `/`. */
function separatorOf(path: string): "/" | "\\" {
  return path.includes("\\") && !path.includes("/") ? "\\" : "/";
}

/**
 * Splits a normalized path into its root (`/`, `C:/` or `//server/share/`)
 * and the rest. Relative paths have an empty root.
 */
function splitRoot(normalized: string): [root: string, rest: string] {
  const unc = /^\/\/[^/]+\/[^/]+/.exec(normalized);
  if (unc) return [`${unc[0]}/`, normalized.slice(unc[0].length + 1)];
  const drive = /^[A-Za-z]:(?:\/|$)/.exec(normalized);
  if (drive) return [`${normalized.slice(0, 2)}/`, normalized.slice(3)];
  if (normalized.startsWith("/")) return ["/", normalized.slice(1)];
  return ["", normalized];
}

function joinRoot(root: string, parts: string[], separator: "/" | "\\"): string {
  const joined = `${root || "/"}${parts.join("/")}`;
  return separator === "\\" ? joined.replace(/\//g, "\\") : joined;
}

export function baseName(path: string): string {
  return path.split(/[\\/]/).filter(Boolean).pop() ?? path;
}

export function dirName(path: string): string {
  const [root, rest] = splitRoot(normalizePath(path));
  const parts = rest.split("/").filter(Boolean);
  parts.pop();
  return joinRoot(root, parts, separatorOf(path));
}

/** Compares paths, ignoring case for Windows drive and UNC paths. */
function comparable(path: string): string {
  const normalized = normalizePath(path);
  return /^([A-Za-z]:|\/\/)/.test(normalized) ? normalized.toLowerCase() : normalized;
}

export function isWithinRoot(path: string, root: string): boolean {
  const normalizedPath = comparable(path);
  const normalizedRoot = comparable(root);
  return (
    normalizedPath === normalizedRoot ||
    normalizedPath.startsWith(normalizedRoot.endsWith("/") ? normalizedRoot : `${normalizedRoot}/`)
  );
}

/** The most specific root containing `path`. */
export function rootForPath(path: string, roots: string[]): string | null {
  let best: string | null = null;
  for (const root of roots) {
    if (isWithinRoot(path, root) && (best === null || root.length > best.length)) best = root;
  }
  return best;
}

/** Abbreviates the home folder as `~` for display. */
export function displayPath(path: string): string {
  const posix = /^(\/Users\/[^/]+|\/home\/[^/]+)(\/.*)?$/.exec(path);
  if (posix) return `~${posix[2] ?? ""}`;
  const windows = /^[A-Za-z]:[\\/]Users[\\/][^\\/]+([\\/].*)?$/i.exec(path);
  if (windows) return `~${windows[1] ?? ""}`;
  return path;
}

/**
 * Resolves a relative reference (as found in a README) against a directory.
 * Query strings and fragments are dropped; `..` never climbs above the root
 * (`/`, a drive or a UNC share).
 */
export function resolveRelative(baseDir: string, reference: string): string {
  let clean = reference.split(/[?#]/)[0];
  try {
    clean = decodeURIComponent(clean);
  } catch {
    // Keep the raw reference when it is not valid percent-encoding.
  }
  const [root, rest] = splitRoot(normalizePath(baseDir));
  const parts = clean.startsWith("/") ? [] : rest.split("/").filter(Boolean);
  for (const segment of clean.split("/")) {
    if (!segment || segment === ".") continue;
    if (segment === "..") parts.pop();
    else parts.push(segment);
  }
  return joinRoot(root, parts, separatorOf(baseDir));
}

/** Joins a `/`-separated relative path (as Git reports it) onto a folder, in the folder's separator style. */
export function joinPath(base: string, relative: string): string {
  const separator = separatorOf(base);
  const tail = relative.replace(/^[\\/]+/, "");
  const joined = `${base.replace(/[\\/]+$/, "")}/${tail}`;
  return separator === "\\" ? joined.replace(/\//g, "\\") : joined;
}

/** `path` relative to `root`, `/`-separated, or null when it is outside. */
export function relativeTo(path: string, root: string): string | null {
  if (!isWithinRoot(path, root)) return null;
  return normalizePath(path).slice(normalizePath(root).replace(/\/$/, "").length).replace(/^\//, "");
}
