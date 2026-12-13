import { memo, useMemo } from "react";
import { HEADING_PREFIX, renderMarkdown, type MarkdownContext } from "../markdown";

export const ReadmeView = memo(function ReadmeView({
  markdown,
  context,
  onLocalLink,
  onExternalLink,
}: {
  markdown: string;
  context?: MarkdownContext;
  onLocalLink?: (path: string) => void;
  onExternalLink: (url: string) => void;
}) {
  const html = useMemo(() => renderMarkdown(markdown, context), [markdown, context]);

  function handleClick(event: React.MouseEvent<HTMLDivElement>) {
    const anchor = (event.target as HTMLElement).closest("a");
    if (!anchor) return;
    event.preventDefault();
    const target = anchor.getAttribute("data-anchor");
    if (target !== null) {
      const container = event.currentTarget;
      const heading =
        container.querySelector(`#${CSS.escape(`${HEADING_PREFIX}${target}`)}`) ??
        container.querySelector(`#${CSS.escape(target)}`);
      heading?.scrollIntoView({ behavior: "smooth", block: "start" });
      return;
    }
    const local = anchor.getAttribute("data-local-path");
    if (local && onLocalLink) {
      onLocalLink(local);
      return;
    }
    const external = anchor.getAttribute("data-external");
    if (external && /^(https?:|mailto:)/i.test(external)) onExternalLink(external);
  }

  return (
    <article
      className="markdown-body"
      onClick={handleClick}
      dangerouslySetInnerHTML={{ __html: html }}
    />
  );
});
