import { useCallback, useEffect, useRef, useState } from "react";
import { api, onEvent } from "./api";
import { cloneName, isPending, type CloneJob } from "./clone";

/** How long finished clones stay in the list before they tidy themselves away. */
const FINISHED_LINGER_MS = 8000;

interface CloneProgressEvent {
  id: string;
  phase: string;
  fraction: number;
}

/**
 * Clones repositories one at a time, in the order they were asked for. New
 * requests join the queue while earlier ones run, so typing a repository and
 * moving on to the next starts the first straight away.
 */
export function useCloneQueue(onFinished: (job: CloneJob) => void | Promise<void>) {
  const [jobs, setJobs] = useState<CloneJob[]>([]);
  const running = useRef(false);
  const sequence = useRef(0);
  const finished = useRef(onFinished);
  finished.current = onFinished;

  useEffect(
    () =>
      onEvent<CloneProgressEvent>("clone-progress", ({ id, phase, fraction }) =>
        setJobs((current) =>
          current.map((job) => (job.id === id && job.state === "cloning" ? { ...job, phase, fraction } : job)),
        ),
      ),
    [],
  );

  const dismiss = useCallback((id: string) => {
    setJobs((current) => current.filter((job) => job.id !== id || job.state === "cloning"));
  }, []);

  useEffect(() => {
    if (running.current) return;
    const next = jobs.find((job) => job.state === "queued");
    if (!next) return;
    running.current = true;
    setJobs((current) => current.map((job) => (job.id === next.id ? { ...job, state: "cloning" } : job)));
    void (async () => {
      let done: CloneJob;
      try {
        const result = await api.cloneRepository(next.id, next.root, next.source);
        done = {
          ...next,
          state: result.state,
          name: result.name ?? next.name,
          path: result.path,
          message: result.message,
          fraction: null,
          phase: null,
        };
      } catch (reason) {
        done = { ...next, state: "failed", message: String(reason), fraction: null, phase: null };
      }
      setJobs((current) => current.map((job) => (job.id === done.id ? done : job)));
      running.current = false;
      if (done.state !== "failed") window.setTimeout(() => dismiss(done.id), FINISHED_LINGER_MS);
      try {
        await finished.current(done);
      } catch {
        // The caller reports its own failures; the queue carries on regardless.
      }
    })();
  }, [jobs, dismiss]);

  /** Queues each source for cloning into `root`, skipping any already queued there. */
  const enqueue = useCallback((root: string, sources: string[]) => {
    setJobs((current) => {
      const added: CloneJob[] = [];
      for (const source of sources) {
        if (isPending([...current, ...added], root, source)) continue;
        added.push({
          id: `clone-${++sequence.current}`,
          source: source.trim(),
          root,
          name: cloneName(source),
          state: "queued",
          fraction: null,
          phase: null,
          message: null,
          path: null,
        });
      }
      return added.length > 0 ? [...current, ...added] : current;
    });
  }, []);

  return { jobs, enqueue, dismiss };
}
