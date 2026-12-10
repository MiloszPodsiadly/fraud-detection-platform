import type { Ref } from "react";
import { RiskBadge } from "./RiskBadge.jsx";
import { formatDateTime } from "../utils/format.js";

interface DetailHeaderProps {
  title: string;
  entityType: string;
  entityId: string;
  workspaceLabel: string;
  status?: string | null;
  riskLevel?: string | null;
  actionState?: string | null;
  lastLoadedAt?: string | null;
  onBack: () => void;
  headingRef?: Ref<HTMLHeadingElement>;
  headingId?: string;
}

export function DetailHeader({
  title,
  entityType,
  entityId,
  workspaceLabel,
  status,
  riskLevel,
  actionState,
  lastLoadedAt,
  onBack,
  headingRef,
  headingId = "detail-heading"
}: DetailHeaderProps) {
  const breadcrumbItems = [workspaceLabel, entityType, entityId].filter(Boolean);

  return (
    <header className="detailsHeader detailHeader" aria-labelledby={headingId}>
      <div>
        <button
          className="backButton"
          type="button"
          onClick={onBack}
          aria-label={`Back to ${workspaceLabel || "workspace"}`}
        >
          Back to {workspaceLabel || "workspace"}
        </button>
        <nav className="eyebrow" aria-label="Breadcrumb">
          <ol className="breadcrumbList">
            {breadcrumbItems.map((item, index) => (
              <li key={`${item}-${index}`}>
                {index > 0 && <span aria-hidden="true"> &gt; </span>}
                <span>{item}</span>
              </li>
            ))}
          </ol>
        </nav>
        <h2 id={headingId} ref={headingRef} tabIndex={-1}>{title}</h2>
        <dl className="detailHeaderMeta">
          <div><dt>Entity ID</dt><dd><code className="detailEntityId">{entityId || "Unknown"}</code></dd></div>
          {status && <div><dt>Status</dt><dd><span className="statusPill">{status}</span></dd></div>}
          {actionState && <div><dt>Actions</dt><dd>{actionState}</dd></div>}
          {lastLoadedAt && <div><dt>Last successful load</dt><dd><time dateTime={lastLoadedAt}>{formatDateTime(lastLoadedAt)}</time></dd></div>}
        </dl>
      </div>
      {riskLevel ? <RiskBadge riskLevel={riskLevel} /> : null}
    </header>
  );
}
