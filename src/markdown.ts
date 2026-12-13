import DOMPurify from "dompurify";
import { marked } from "marked";

marked.setOptions({
  gfm: true,
  breaks: false,
});

export interface MarkdownContext {
  fullName: string;
  branch: string;
}

function rewriteUrl(url: string, context: MarkdownContext | undefined, image: boolean): string {
  if (!context) return url;
  if (/^(https?:|data:|mailto:|tel:|#|\/)/i.test(url)) return url;
  const clean = url.replace(/^\.\//, "");
  if (image) {
    return `https://raw.githubusercontent.com/${context.fullName}/${context.branch}/${clean}`;
  }
  return `https://github.com/${context.fullName}/blob/${context.branch}/${clean}`;
}

export function renderMarkdown(markdown: string, context?: MarkdownContext): string {
  try {
    const parsed = marked.parse(markdown, { async: false }) as string;
    const document = new DOMParser().parseFromString(parsed, "text/html");
    document.querySelectorAll("a").forEach((anchor) => {
      const href = anchor.getAttribute("href");
      if (href) anchor.setAttribute("href", rewriteUrl(href, context, false));
      anchor.setAttribute("target", "_blank");
      anchor.setAttribute("rel", "noreferrer noopener");
    });
    document.querySelectorAll("img").forEach((image) => {
      const src = image.getAttribute("src");
      if (src) image.setAttribute("src", rewriteUrl(src, context, true));
      image.setAttribute("loading", "lazy");
    });
    document.querySelectorAll("input[type='checkbox']").forEach((checkbox) => {
      checkbox.setAttribute("disabled", "true");
    });
    return DOMPurify.sanitize(document.body.innerHTML, {
      ADD_ATTR: ["target", "rel", "loading"],
    });
  } catch {
    return DOMPurify.sanitize(`<pre>${markdown.replace(/</g, "&lt;")}</pre>`);
  }
}
