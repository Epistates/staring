import DOMPurify from "dompurify";
import { marked } from "marked";
import { resolveRelative } from "./paths";

marked.setOptions({
  gfm: true,
  breaks: false,
});

/**
 * Where a README lives, so relative links and images resolve.
 * - `local`: a README on disk. Images load from disk; links open in-app.
 * - `remote`: a README fetched from GitHub. Everything resolves on GitHub.
 */
export type MarkdownContext =
  | { kind: "local"; baseDir: string; toFileUrl: (path: string) => string }
  | { kind: "remote"; fullName: string; branch: string };

const ABSOLUTE = /^(https?:|data:|mailto:|tel:|asset:|file:)/i;

export const HEADING_PREFIX = "user-content-";

export function slugify(text: string): string {
  return text
    .trim()
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s_-]/gu, "")
    .replace(/\s/g, "-");
}

function rewriteImage(url: string, context: MarkdownContext | undefined): string {
  if (!context || ABSOLUTE.test(url) || url.startsWith("#")) return url;
  if (context.kind === "local") {
    if (url.startsWith("/")) return url;
    return context.toFileUrl(resolveRelative(context.baseDir, url));
  }
  const clean = url.replace(/^\.?\//, "");
  return `https://raw.githubusercontent.com/${context.fullName}/${context.branch}/${clean}`;
}

export function renderMarkdown(markdown: string, context?: MarkdownContext): string {
  try {
    const parsed = marked.parse(markdown, { async: false }) as string;
    const document = new DOMParser().parseFromString(parsed, "text/html");
    const used = new Map<string, number>();
    document.querySelectorAll("h1, h2, h3, h4, h5, h6").forEach((heading) => {
      const base = slugify(heading.textContent ?? "");
      if (!base) return;
      const count = used.get(base) ?? 0;
      used.set(base, count + 1);
      heading.setAttribute("id", `${HEADING_PREFIX}${count ? `${base}-${count}` : base}`);
    });
    document.querySelectorAll("a").forEach((anchor) => {
      const href = anchor.getAttribute("href");
      if (!href) return;
      if (href.startsWith("#")) {
        anchor.setAttribute("data-anchor", href.slice(1));
        return;
      }
      if (ABSOLUTE.test(href)) {
        anchor.setAttribute("data-external", href);
        return;
      }
      if (context?.kind === "local") {
        anchor.setAttribute("data-local-path", resolveRelative(context.baseDir, href));
      } else if (context?.kind === "remote") {
        const clean = href.replace(/^\.?\//, "");
        anchor.setAttribute(
          "data-external",
          `https://github.com/${context.fullName}/blob/${context.branch}/${clean}`,
        );
      }
    });
    document.querySelectorAll("img").forEach((image) => {
      const src = image.getAttribute("src");
      if (src) image.setAttribute("src", rewriteImage(src, context));
      image.setAttribute("loading", "lazy");
    });
    document.querySelectorAll("source[srcset]").forEach((source) => {
      const srcset = source.getAttribute("srcset");
      if (srcset && !srcset.includes(",")) {
        source.setAttribute("srcset", rewriteImage(srcset.trim().split(/\s+/)[0], context));
      }
    });
    document.querySelectorAll("input[type='checkbox']").forEach((checkbox) => {
      checkbox.setAttribute("disabled", "true");
    });
    return DOMPurify.sanitize(document.body.innerHTML, {
      ADD_ATTR: ["loading", "data-anchor", "data-external", "data-local-path"],
      ALLOWED_URI_REGEXP:
        /^(?:(?:https?|mailto|tel|asset):|[^a-z]|[a-z+.-]+(?:[^a-z+.\-:]|$))/i,
    });
  } catch {
    return DOMPurify.sanitize(`<pre>${markdown.replace(/</g, "&lt;")}</pre>`);
  }
}

function comparable(value: string): string {
  return value
    .replace(/<[^>]+>/g, "")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]/gu, "");
}

/**
 * Drops a README's opening title when it only repeats the repository name,
 * which the detail header already shows. Handles `# Name`, `Name\n===` and
 * `<h1>Name</h1>`.
 */
export function withoutLeadingTitle(markdown: string, name: string): string {
  const patterns = [
    /^\s*#[ \t]+(.+?)[ \t#]*(?:\r?\n|$)/,
    /^\s*([^\n]+)\r?\n=+[ \t]*(?:\r?\n|$)/,
    /^\s*<h1\b[^>]*>([\s\S]*?)<\/h1>[ \t]*(?:\r?\n|$)/i,
  ];
  const target = comparable(name);
  if (!target) return markdown;
  for (const pattern of patterns) {
    const match = pattern.exec(markdown);
    if (match && comparable(match[1].replace(/[`*_]/g, "")) === target) {
      return markdown.slice(match[0].length);
    }
  }
  return markdown;
}
