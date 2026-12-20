import type { CloneState } from "./types";

/** Where one requested clone stands. */
export type CloneJobState = "queued" | "cloning" | CloneState;

export interface CloneJob {
  id: string;
  source: string;
  root: string;
  /** Folder name the clone will most likely get, for display before Git answers. */
  name: string;
  state: CloneJobState;
  /** Overall progress from 0 to 1 while cloning, once Git reports any. */
  fraction: number | null;
  phase: string | null;
  message: string | null;
  path: string | null;
}

/** The non-empty, trimmed lines of what was typed or pasted. */
export function cloneSources(text: string): string[] {
  return text
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);
}

/**
 * A display name for a clone source: the repository segment of shorthand,
 * page links and HTTPS or SSH URLs. The backend decides the real folder name.
 */
export function cloneName(source: string): string {
  const path = source
    .trim()
    .replace(/[?#].*$/, "")
    .replace(/^[a-z+]+:\/\/[^/]+\//i, "")
    .replace(/^[^@/\s]+@[^:/\s]+:/, "")
    .replace(/^(www\.)?github\.com\//i, "");
  const segments = path.split("/").filter(Boolean);
  // GitHub page links put the repository second: owner/repo/tree/main/docs.
  const repo = /github\.com/i.test(source) && segments.length > 2 ? segments[1] : segments[segments.length - 1];
  return (repo ?? source).replace(/\.git$/i, "") || source;
}

/** Whether a source is already waiting for or being cloned into `root`. */
export function isPending(jobs: CloneJob[], root: string, source: string): boolean {
  const key = source.trim().toLowerCase();
  return jobs.some(
    (job) => job.root === root && job.source.toLowerCase() === key && (job.state === "queued" || job.state === "cloning"),
  );
}

/** Shorthand also matches library paths, so keep it searchable until Clone is chosen. */
export function cloneInput(text: string): "search" | "shorthand" | "clone" {
  const sources = cloneSources(text);
  if (sources.length > 1) return "clone";
  const source = sources[0] ?? "";
  if (/\s/.test(source)) return "search";
  if (/^(?:(?:https?|ssh|git):\/\/|[^/@:]+@[^/:]+:.+|[\w.-]+\.[\w-]+\/.+\/.+)/i.test(source)) return "clone";
  const parts = source.replace(/\.git$/, "").split("/");
  return parts.length === 2 && parts.every((part) => /^[\w.-]+$/.test(part) && part !== "." && part !== "..")
    ? "shorthand"
    : "search";
}
