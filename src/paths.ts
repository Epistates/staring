export function normalizePath(path: string): string {
  return path.replace(/\\/g, "/").replace(/\/+$/, "") || "/";
}

export function baseName(path: string): string {
  return path.split(/[\\/]/).filter(Boolean).pop() ?? path;
}

export function dirName(path: string): string {
  const normalized = normalizePath(path);
  const index = normalized.lastIndexOf("/");
  if (index <= 0) return "/";
  return normalized.slice(0, index);
}

export function isWithinRoot(path: string, root: string): boolean {
  const normalizedPath = normalizePath(path);
  const normalizedRoot = normalizePath(root);
  return (
    normalizedPath === normalizedRoot || normalizedPath.startsWith(`${normalizedRoot}/`)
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
  const match = /^(\/Users\/[^/]+|\/home\/[^/]+)(\/.*)?$/.exec(path);
  if (!match) return path;
  return `~${match[2] ?? ""}`;
}

/**
 * Resolves a relative reference (as found in a README) against a directory.
 * Query strings and fragments are dropped; `..` never climbs above `/`.
 */
export function resolveRelative(baseDir: string, reference: string): string {
  let clean = reference.split(/[?#]/)[0];
  try {
    clean = decodeURIComponent(clean);
  } catch {
    // Keep the raw reference when it is not valid percent-encoding.
  }
  const parts = clean.startsWith("/") ? [] : normalizePath(baseDir).split("/").filter(Boolean);
  for (const segment of clean.split("/")) {
    if (!segment || segment === ".") continue;
    if (segment === "..") parts.pop();
    else parts.push(segment);
  }
  return `/${parts.join("/")}`;
}
