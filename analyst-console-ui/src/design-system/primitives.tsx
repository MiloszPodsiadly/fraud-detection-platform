import { useEffect, useId, useRef, useState } from "react";
import type {
  ButtonHTMLAttributes,
  FormEventHandler,
  InputHTMLAttributes,
  KeyboardEvent as ReactKeyboardEvent,
  ReactNode,
  SelectHTMLAttributes
} from "react";
import { createPortal } from "react-dom";

type ButtonVariant = "primary" | "secondary" | "danger" | "quiet";

export function Button({ variant = "secondary", className = "", ...props }: ButtonHTMLAttributes<HTMLButtonElement> & { variant?: ButtonVariant }) {
  return <button {...props} className={["ds-button", `ds-button-${variant}`, className].filter(Boolean).join(" ")} />;
}

interface FieldMetaProps {
  label: string;
  hint?: string;
  error?: string;
  id?: string;
}

export function TextInput({ label, hint, error, id, className = "", ...props }: FieldMetaProps & InputHTMLAttributes<HTMLInputElement>) {
  const generatedId = useId();
  const inputId = id || generatedId;
  const descriptionId = `${inputId}-description`;
  return (
    <div className="ds-field">
      <label className="ds-field-label" htmlFor={inputId}>{label}</label>
      <input
        {...props}
        id={inputId}
        className={["ds-input", className].filter(Boolean).join(" ")}
        aria-invalid={error ? true : props["aria-invalid"]}
        aria-describedby={error || hint ? descriptionId : props["aria-describedby"]}
      />
      {(error || hint) && <span id={descriptionId} className={error ? "ds-field-error" : "ds-field-hint"}>{error || hint}</span>}
    </div>
  );
}

export function SelectField({ label, hint, error, id, className = "", children, ...props }: FieldMetaProps & SelectHTMLAttributes<HTMLSelectElement>) {
  const generatedId = useId();
  const selectId = id || generatedId;
  const descriptionId = `${selectId}-description`;
  return (
    <div className="ds-field">
      <label className="ds-field-label" htmlFor={selectId}>{label}</label>
      <select
        {...props}
        id={selectId}
        className={["ds-input", className].filter(Boolean).join(" ")}
        aria-invalid={error ? true : props["aria-invalid"]}
        aria-describedby={error || hint ? descriptionId : props["aria-describedby"]}
      >
        {children}
      </select>
      {(error || hint) && <span id={descriptionId} className={error ? "ds-field-error" : "ds-field-hint"}>{error || hint}</span>}
    </div>
  );
}

export function FilterBar({ label, onSubmit, children }: { label: string; onSubmit?: FormEventHandler<HTMLFormElement>; children: ReactNode }) {
  return <form className="ds-filter-bar" role="search" aria-label={label} onSubmit={onSubmit}>{children}</form>;
}

export function Card({ title, eyebrow, children, className = "" }: { title?: string; eyebrow?: string; children: ReactNode; className?: string }) {
  return (
    <section className={["ds-card", className].filter(Boolean).join(" ")}>
      {(eyebrow || title) && <header className="ds-card-header">{eyebrow && <p className="ds-eyebrow">{eyebrow}</p>}{title && <h3>{title}</h3>}</header>}
      {children}
    </section>
  );
}

export function Metric({ label, value, detail }: { label: string; value: ReactNode; detail?: ReactNode }) {
  return (
    <article className="ds-metric">
      <dl>
        <dt>{label}</dt>
        <dd>{value}</dd>
      </dl>
      {detail && <p>{detail}</p>}
    </article>
  );
}

export type StatusTone = "neutral" | "positive" | "warning" | "danger" | "critical" | "diagnostic" | "shadow";

export function Status({ tone = "neutral", children }: { tone?: StatusTone; children: ReactNode }) {
  return <span className="ds-status" data-tone={tone}><span className="ds-status-mark" aria-hidden="true" />{children}</span>;
}

export function DataTable({ label, children }: { label: string; children: ReactNode }) {
  return <div className="ds-table-wrap"><table className="ds-table" aria-label={label}>{children}</table></div>;
}

export interface TabItem {
  id: string;
  label: string;
  content: ReactNode;
}

interface TabsProps {
  label: string;
  items: readonly TabItem[];
  keepMounted?: boolean;
  activeTabId?: string;
  initialActiveTabId?: string;
  onActiveTabChange?: (tabId: string) => void;
}

export function Tabs({
  label,
  items,
  keepMounted = false,
  activeTabId,
  initialActiveTabId,
  onActiveTabChange
}: TabsProps) {
  const [internalActiveTabId, setInternalActiveTabId] = useState(
    () => initialActiveTabId && items.some((item) => item.id === initialActiveTabId)
      ? initialActiveTabId
      : items[0]?.id ?? ""
  );
  const tabListId = useId();
  const tabRefs = useRef<Array<HTMLButtonElement | null>>([]);
  if (items.length === 0) return null;
  const selectedTabId = activeTabId ?? internalActiveTabId;
  const selectedIndex = items.findIndex((item) => item.id === selectedTabId);
  const activeTab = selectedIndex >= 0 ? selectedIndex : 0;

  function selectTab(index: number) {
    const item = items[index];
    if (!item) return;
    if (activeTabId === undefined) setInternalActiveTabId(item.id);
    onActiveTabChange?.(item.id);
  }

  function onKeyDown(index: number, event: ReactKeyboardEvent<HTMLButtonElement>) {
    let nextIndex: number | null = null;
    if (event.key === "ArrowRight") nextIndex = (index + 1) % items.length;
    if (event.key === "ArrowLeft") nextIndex = (index - 1 + items.length) % items.length;
    if (event.key === "Home") nextIndex = 0;
    if (event.key === "End") nextIndex = items.length - 1;
    if (nextIndex === null) return;
    event.preventDefault();
    selectTab(nextIndex);
    tabRefs.current[nextIndex]?.focus();
  }

  function renderPanel(item: TabItem, index: number) {
    const tabId = `${tabListId}-tab-${item.id}`;
    const panelId = `${tabListId}-panel-${item.id}`;
    return (
      <div
        key={item.id}
        id={panelId}
        role="tabpanel"
        aria-labelledby={tabId}
        className="ds-tab-panel"
        tabIndex={0}
        hidden={keepMounted && activeTab !== index}
      >
        {item.content}
      </div>
    );
  }

  return (
    <section className="ds-tabs">
      <div className="ds-tab-list" role="tablist" aria-label={label}>
        {items.map((item, index) => {
          const tabId = `${tabListId}-tab-${item.id}`;
          const panelId = `${tabListId}-panel-${item.id}`;
          return (
            <button
              key={item.id}
              ref={(node) => { tabRefs.current[index] = node; }}
              id={tabId}
              type="button"
              role="tab"
              aria-selected={activeTab === index}
              aria-controls={panelId}
              tabIndex={activeTab === index ? 0 : -1}
              className="ds-tab"
              onClick={() => selectTab(index)}
              onKeyDown={(event) => onKeyDown(index, event)}
            >
              {item.label}
            </button>
          );
        })}
      </div>
      {keepMounted ? items.map(renderPanel) : renderPanel(items[activeTab]!, activeTab)}
    </section>
  );
}

export function Tooltip({ label, children }: { label: string; children: ReactNode }) {
  const tooltipId = useId();
  return (
    <span className="ds-tooltip" tabIndex={0} aria-describedby={tooltipId}>
      {children}
      <span id={tooltipId} role="tooltip" className="ds-tooltip-content">{label}</span>
    </span>
  );
}

interface OverlayProps {
  open: boolean;
  title: string;
  onClose: () => void;
  children: ReactNode;
  description?: string;
  className?: string;
}

function ModalFrame({ open, title, onClose, children, description, className = "", kind }: OverlayProps & { kind: "dialog" | "drawer" }) {
  const titleId = useId();
  const descriptionId = useId();
  const dialogRef = useRef<HTMLElement>(null);
  const closeRef = useRef(onClose);
  closeRef.current = onClose;

  useEffect(() => {
    if (!open) return;
    const previouslyFocused = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const mountedDialog = dialogRef.current;
    if (mountedDialog === null) return;
    const dialog: HTMLElement = mountedDialog;

    const focusableSelector = "a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex='-1'])";
    const focusFirst = () => {
      const focusable = dialog.querySelector<HTMLElement>(focusableSelector);
      (focusable || dialog).focus();
    };
    focusFirst();

    function onKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") {
        event.preventDefault();
        closeRef.current();
        return;
      }
      if (event.key !== "Tab") return;
      const focusable = Array.from(dialog.querySelectorAll<HTMLElement>(focusableSelector));
      if (focusable.length === 0) {
        event.preventDefault();
        dialog.focus();
        return;
      }
      const first = focusable[0]!;
      const last = focusable[focusable.length - 1]!;
      if (event.shiftKey && (document.activeElement === first || document.activeElement === dialog)) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    }

    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("keydown", onKeyDown);
      if (previouslyFocused?.isConnected) previouslyFocused.focus();
    };
  }, [open]);

  if (!open || typeof document === "undefined") return null;
  return createPortal(
    <div className="ds-overlay" onMouseDown={(event) => { if (event.target === event.currentTarget) onClose(); }}>
      <section
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        aria-describedby={description ? descriptionId : undefined}
        tabIndex={-1}
        className={["ds-dialog", kind === "drawer" ? "ds-drawer" : "", className].filter(Boolean).join(" ")}
      >
        <header className="ds-dialog-header">
          <div><h2 id={titleId}>{title}</h2>{description && <p id={descriptionId}>{description}</p>}</div>
          <Button type="button" variant="quiet" aria-label={`Close ${title}`} onClick={onClose}>Close</Button>
        </header>
        <div className="ds-dialog-body">{children}</div>
      </section>
    </div>,
    document.body
  );
}

export function Dialog(props: OverlayProps) {
  return <ModalFrame {...props} kind="dialog" />;
}

export function Drawer(props: OverlayProps) {
  return <ModalFrame {...props} kind="drawer" />;
}

export function Skeleton({ label = "Loading content" }: { label?: string }) {
  return <div className="ds-skeleton" role="status" aria-label={label}><span aria-hidden="true" /></div>;
}

export function EmptyState({ title, children }: { title: string; children: ReactNode }) {
  return <section className="ds-state ds-empty-state"><p className="ds-state-mark" aria-hidden="true">—</p><h3>{title}</h3><p>{children}</p></section>;
}

export function ErrorState({ title, children }: { title: string; children: ReactNode }) {
  return <section className="ds-state ds-error-state" role="alert"><p className="ds-state-mark" aria-hidden="true">!</p><h3>{title}</h3><p>{children}</p></section>;
}

export type DataStateKind = "stale" | "partial" | "unauthorized" | "not-configured";

export function NoticeState({ kind, title, children }: { kind: DataStateKind; title: string; children: ReactNode }) {
  return (
    <section className="ds-state ds-notice-state" data-state={kind} role="status">
      <p className="ds-state-mark" aria-hidden="true">i</p>
      <h3>{title}</h3>
      <p>{children}</p>
      <span className="ds-state-label">{stateLabel(kind)}</span>
    </section>
  );
}

export function ChartContainer({ label, description, children }: { label: string; description?: string; children: ReactNode }) {
  const descriptionId = useId();
  return (
    <figure className="ds-chart" aria-label={label} aria-describedby={description ? descriptionId : undefined}>
      <figcaption><strong>{label}</strong>{description && <span id={descriptionId}>{description}</span>}</figcaption>
      {children}
    </figure>
  );
}

export function TruncatedText({ children, className = "" }: { children: string; className?: string }) {
  return <span className={["ds-truncate", className].filter(Boolean).join(" ")} title={children}>{children}</span>;
}

function stateLabel(kind: DataStateKind): string {
  switch (kind) {
    case "stale": return "Stale data";
    case "partial": return "Partial data";
    case "unauthorized": return "Access denied";
    case "not-configured": return "Not configured";
  }
}
