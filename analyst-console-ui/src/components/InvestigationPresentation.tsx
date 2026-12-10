import type { ReactNode } from "react";

export interface InvestigationSectionLink {
  id: string;
  label: string;
}

export function InvestigationSectionNavigation({
  items,
  label = "Investigation sections"
}: {
  items: readonly InvestigationSectionLink[];
  label?: string;
}) {
  if (items.length === 0) return null;

  return (
    <nav className="investigationSectionNavigation" aria-label={label}>
      {items.map(({ id, label: itemLabel }) => (
        <a key={id} href={`#${id}`}>{itemLabel}</a>
      ))}
    </nav>
  );
}

export function InvestigationSection({
  id,
  title,
  eyebrow,
  description,
  children
}: {
  id: string;
  title: string;
  eyebrow?: string;
  description?: string;
  children: ReactNode;
}) {
  const headingId = `${id}-heading`;
  return (
    <section className="investigationSection" id={id} aria-labelledby={headingId}>
      <header className="investigationSectionHeader">
        {eyebrow && <p className="eyebrow">{eyebrow}</p>}
        <h2 id={headingId}>{title}</h2>
        {description && <p className="sectionCopy">{description}</p>}
      </header>
      {children}
    </section>
  );
}

export interface EvidenceField {
  label: string;
  value: ReactNode;
}

export function EvidenceFields({
  items,
  emptyLabel = "Not supplied"
}: {
  items: readonly EvidenceField[];
  emptyLabel?: string;
}) {
  return (
    <dl className="evidenceFields">
      {items.map(({ label, value }) => {
        const isMissing = value === null || value === undefined || value === "";
        return (
          <div className="evidenceField" key={label}>
            <dt>{label}</dt>
            <dd>{isMissing ? <span className="muted">{emptyLabel}</span> : value}</dd>
          </div>
        );
      })}
    </dl>
  );
}

export function InvestigationTableViewport({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="tableWrap investigationTableViewport" role="region" aria-label={label} tabIndex={0}>
      {children}
    </div>
  );
}
