import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type ButtonHTMLAttributes,
  type ReactNode,
} from "react";
import { createPortal } from "react-dom";
import type { LucideIcon } from "lucide-react";
import { Check, ChevronDown, Loader2, X } from "lucide-react";
import { formatShortcut } from "../platform";

export function cx(...names: (string | false | null | undefined)[]): string {
  return names.filter(Boolean).join(" ");
}

export function IconButton({
  icon: Icon,
  label,
  active,
  className,
  size = 15,
  ...props
}: ButtonHTMLAttributes<HTMLButtonElement> & {
  icon: LucideIcon;
  label: string;
  active?: boolean;
  size?: number;
}) {
  return (
    <button
      type="button"
      className={cx("icon-button", active && "active", className)}
      title={label}
      aria-label={label}
      aria-pressed={active}
      {...props}
    >
      <Icon size={size} strokeWidth={1.75} />
    </button>
  );
}

export function Button({
  icon: Icon,
  children,
  variant = "secondary",
  busy,
  className,
  shortcut,
  ...props
}: ButtonHTMLAttributes<HTMLButtonElement> & {
  icon?: LucideIcon;
  variant?: "primary" | "secondary" | "ghost" | "danger";
  busy?: boolean;
  shortcut?: string;
}) {
  return (
    <button type="button" className={cx("button", `button-${variant}`, className)} {...props}>
      {busy ? <Spinner size={13} /> : Icon ? <Icon size={14} strokeWidth={1.75} /> : null}
      {children && <span>{children}</span>}
      {shortcut && <Kbd>{formatShortcut(shortcut)}</Kbd>}
    </button>
  );
}

export function Kbd({ children }: { children: ReactNode }) {
  return <kbd className="kbd">{children}</kbd>;
}

export function Badge({
  children,
  tone = "neutral",
  className,
  title,
}: {
  children: ReactNode;
  tone?: "neutral" | "accent" | "warn" | "danger" | "ahead" | "behind" | "muted";
  className?: string;
  title?: string;
}) {
  return (
    <span className={cx("badge", `tone-${tone}`, className)} title={title}>
      {children}
    </span>
  );
}

export function LanguageDot({ color, size = 8 }: { color: string; size?: number }) {
  return (
    <span
      className="language-dot"
      style={{ backgroundColor: color, width: size, height: size }}
      aria-hidden
    />
  );
}

export function Spinner({ size = 16 }: { size?: number }) {
  return <Loader2 className="spin" size={size} aria-label="Loading" />;
}

export function EmptyState({
  icon: Icon,
  title,
  description,
  action,
  compact,
}: {
  icon: LucideIcon;
  title: string;
  description?: ReactNode;
  action?: ReactNode;
  compact?: boolean;
}) {
  return (
    <div className={cx("empty-state", compact && "compact")}>
      <div className="empty-icon">
        <Icon size={compact ? 20 : 26} strokeWidth={1.5} />
      </div>
      <h3>{title}</h3>
      {description && <p>{description}</p>}
      {action && <div className="empty-actions">{action}</div>}
    </div>
  );
}

export function Modal({
  title,
  subtitle,
  onClose,
  children,
  footer,
  width = 560,
  className,
}: {
  title: ReactNode;
  subtitle?: ReactNode;
  onClose: () => void;
  children: ReactNode;
  footer?: ReactNode;
  width?: number;
  className?: string;
}) {
  const dialog = useRef<HTMLDivElement>(null);
  const close = useRef(onClose);
  close.current = onClose;
  useEffect(() => {
    const previous = document.activeElement as HTMLElement | null;
    const handler = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !event.defaultPrevented) {
        event.stopPropagation();
        close.current();
      }
    };
    window.addEventListener("keydown", handler, true);
    if (!dialog.current?.contains(document.activeElement)) {
      dialog.current?.querySelector<HTMLElement>("[autofocus], input, textarea, button")?.focus();
    }
    return () => {
      window.removeEventListener("keydown", handler, true);
      previous?.focus?.();
    };
  }, []);
  return createPortal(
    <div className="modal-backdrop" onMouseDown={onClose}>
      <div
        ref={dialog}
        className={cx("modal", className)}
        style={{ width }}
        role="dialog"
        aria-modal
        onMouseDown={(event) => event.stopPropagation()}
      >
        <header className="modal-header">
          <div>
            <h2>{title}</h2>
            {subtitle && <p>{subtitle}</p>}
          </div>
          <IconButton icon={X} label="Close" onClick={onClose} />
        </header>
        <div className="modal-body">{children}</div>
        {footer && <footer className="modal-footer">{footer}</footer>}
      </div>
    </div>,
    document.body,
  );
}

export interface MenuItem {
  id: string;
  label: string;
  icon?: LucideIcon;
  shortcut?: string;
  disabled?: boolean;
  danger?: boolean;
  checked?: boolean;
  onSelect: () => void;
}

export type MenuEntry = MenuItem | "separator" | { heading: string };

/** A floating menu anchored at a point; closes on outside click, Escape, or selection. */
export function Menu({
  x,
  y,
  entries,
  onClose,
  minWidth = 200,
}: {
  x: number;
  y: number;
  entries: MenuEntry[];
  onClose: () => void;
  minWidth?: number;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const [position, setPosition] = useState({ left: x, top: y });
  const items = entries.filter((entry): entry is MenuItem => typeof entry === "object" && "id" in entry);
  const [active, setActive] = useState(-1);

  useLayoutEffect(() => {
    const element = ref.current;
    if (!element) return;
    const { width, height } = element.getBoundingClientRect();
    setPosition({
      left: Math.max(8, Math.min(x, window.innerWidth - width - 8)),
      top: Math.max(8, Math.min(y, window.innerHeight - height - 8)),
    });
    element.focus();
  }, [x, y]);

  useEffect(() => {
    const close = (event: MouseEvent) => {
      if (!ref.current?.contains(event.target as Node)) onClose();
    };
    const keys = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        event.stopPropagation();
        onClose();
      } else if (event.key === "ArrowDown" || event.key === "ArrowUp") {
        event.preventDefault();
        event.stopPropagation();
        const enabled = items.map((item, index) => (item.disabled ? -1 : index)).filter((index) => index >= 0);
        if (enabled.length === 0) return;
        const current = enabled.indexOf(active);
        const next =
          event.key === "ArrowDown"
            ? enabled[(current + 1) % enabled.length]
            : enabled[(current - 1 + enabled.length) % enabled.length];
        setActive(next);
      } else if (event.key === "Enter" && active >= 0) {
        event.preventDefault();
        event.stopPropagation();
        const item = items[active];
        if (item && !item.disabled) {
          onClose();
          item.onSelect();
        }
      }
    };
    window.addEventListener("mousedown", close, true);
    window.addEventListener("keydown", keys, true);
    window.addEventListener("blur", onClose);
    window.addEventListener("resize", onClose);
    return () => {
      window.removeEventListener("mousedown", close, true);
      window.removeEventListener("keydown", keys, true);
      window.removeEventListener("blur", onClose);
      window.removeEventListener("resize", onClose);
    };
  }, [active, items, onClose]);

  return createPortal(
    <div
      ref={ref}
      className="menu"
      role="menu"
      tabIndex={-1}
      style={{ left: position.left, top: position.top, minWidth }}
      onContextMenu={(event) => event.preventDefault()}
    >
      {entries.map((entry, index) => {
        if (entry === "separator") return <div key={`separator-${index}`} className="menu-separator" />;
        if ("heading" in entry) {
          return (
            <div key={`heading-${entry.heading}`} className="menu-heading">
              {entry.heading}
            </div>
          );
        }
        const Icon = entry.icon;
        const itemIndex = items.indexOf(entry);
        return (
          <button
            key={entry.id}
            type="button"
            role="menuitem"
            className={cx("menu-item", entry.danger && "danger", itemIndex === active && "active")}
            disabled={entry.disabled}
            onMouseEnter={() => setActive(itemIndex)}
            onClick={() => {
              onClose();
              entry.onSelect();
            }}
          >
            <span className="menu-icon">
              {entry.checked ? (
                <Check size={14} strokeWidth={2} />
              ) : Icon ? (
                <Icon size={14} strokeWidth={1.75} />
              ) : null}
            </span>
            <span className="menu-label">{entry.label}</span>
            {entry.shortcut && <span className="menu-shortcut">{formatShortcut(entry.shortcut)}</span>}
          </button>
        );
      })}
    </div>,
    document.body,
  );
}

/** A compact button that opens a menu of choices. */
export function MenuButton({
  label,
  icon: Icon,
  entries,
  title,
  className,
  showChevron = true,
}: {
  label?: ReactNode;
  icon?: LucideIcon;
  entries: MenuEntry[];
  title?: string;
  className?: string;
  showChevron?: boolean;
}) {
  const [anchor, setAnchor] = useState<{ x: number; y: number } | null>(null);
  // The menu closes itself on the mousedown that precedes this button's click;
  // remember when, so that click doesn't immediately reopen it.
  const closedAt = useRef(0);
  return (
    <>
      <button
        type="button"
        className={cx("menu-button", anchor && "open", className)}
        title={title}
        aria-label={title}
        aria-haspopup="menu"
        aria-expanded={Boolean(anchor)}
        onClick={(event) => {
          if (performance.now() - closedAt.current < 300) return;
          const rect = event.currentTarget.getBoundingClientRect();
          setAnchor(anchor ? null : { x: rect.left, y: rect.bottom + 4 });
        }}
      >
        {Icon && <Icon size={14} strokeWidth={1.75} />}
        {label && <span>{label}</span>}
        {showChevron && <ChevronDown size={12} strokeWidth={2} className="menu-chevron" />}
      </button>
      {anchor && (
        <Menu
          x={anchor.x}
          y={anchor.y}
          entries={entries}
          onClose={() => {
            closedAt.current = performance.now();
            setAnchor(null);
          }}
        />
      )}
    </>
  );
}

export function ProgressBar({ value, total }: { value: number; total: number }) {
  const percent = total > 0 ? Math.min(100, (value / total) * 100) : 0;
  return (
    <div
      className={cx("progress", total === 0 && "indeterminate")}
      role="progressbar"
      aria-valuemin={0}
      aria-valuemax={total}
      aria-valuenow={value}
    >
      <span style={{ width: total > 0 ? `${percent}%` : undefined }} />
    </div>
  );
}

export interface Toast {
  id: number;
  message: string;
  kind: "info" | "error";
  action?: { label: string; run: () => void };
}

export function Toasts({ toasts, onDismiss }: { toasts: Toast[]; onDismiss: (id: number) => void }) {
  if (toasts.length === 0) return null;
  return createPortal(
    <div className="toasts" role="status" aria-live="polite">
      {toasts.map((toast) => (
        <div key={toast.id} className={cx("toast", `toast-${toast.kind}`)}>
          <span className="toast-message">{toast.message}</span>
          {toast.action && (
            <button
              type="button"
              className="toast-action"
              onClick={() => {
                toast.action?.run();
                onDismiss(toast.id);
              }}
            >
              {toast.action.label}
            </button>
          )}
          <button type="button" className="toast-close" onClick={() => onDismiss(toast.id)} aria-label="Dismiss">
            <X size={12} />
          </button>
        </div>
      ))}
    </div>,
    document.body,
  );
}
