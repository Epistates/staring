import { useMemo } from "react";
import { openUrl } from "@tauri-apps/plugin-opener";
import { renderMarkdown, type MarkdownContext } from "../markdown";

export function ReadmeView({
  markdown,
  context,
}: {
  markdown: string;
  context?: MarkdownContext;
}) {
  const html = useMemo(() => renderMarkdown(markdown, context), [markdown, context]);
  function handleClick(event: React.MouseEvent<HTMLDivElement>) {
    const anchor = (event.target as HTMLElement).closest("a");
    if (!anchor) return;
    const href = anchor.getAttribute("href");
    if (!href) return;
    event.preventDefault();
    if (/^(https?:|mailto:)/i.test(href)) {
      openUrl(href).catch(() => undefined);
    }
  }
  return (
    <div
      className="markdown-body"
      onClick={handleClick}
      dangerouslySetInnerHTML={{ __html: html }}
    />
  );
}
