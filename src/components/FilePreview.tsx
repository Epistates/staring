import { useState } from "react";
import { ArrowLeft, ExternalLink, FolderOpen } from "lucide-react";
import { api } from "../api";
import { baseName, displayPath } from "../paths";
import { revealLabel } from "../platform";
import { FileView } from "./FileBrowser";
import { Button, IconButton, Modal } from "./ui";

/** A file opened from a README link or the working-tree change list. */
export function FilePreview({
  path,
  onClose,
  localFileUrl,
  onOpenUrl,
}: {
  path: string;
  onClose: () => void;
  localFileUrl: (path: string) => string;
  onOpenUrl: (url: string) => void;
}) {
  const [stack, setStack] = useState<string[]>([path]);
  const current = stack[stack.length - 1];
  return (
    <Modal
      title={
        <span className="preview-title">
          {stack.length > 1 && (
            <IconButton icon={ArrowLeft} label="Back" size={14} onClick={() => setStack(stack.slice(0, -1))} />
          )}
          {baseName(current)}
        </span>
      }
      subtitle={<span className="mono">{displayPath(current)}</span>}
      onClose={onClose}
      width={900}
      className="file-preview-modal"
      footer={
        <>
          <Button icon={FolderOpen} onClick={() => api.revealPath(current)}>
            {revealLabel()}
          </Button>
          <Button icon={ExternalLink} onClick={() => api.openPath(current)}>
            Open with default app
          </Button>
        </>
      }
    >
      <FileView
        path={current}
        localFileUrl={localFileUrl}
        onOpenUrl={onOpenUrl}
        onLocalLink={(next) => setStack([...stack, next])}
      />
    </Modal>
  );
}
