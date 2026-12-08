const RISK_LEVELS = ["ALL", "LOW", "MEDIUM", "HIGH", "CRITICAL"];
const STATUSES = ["ALL", "OPEN", "IN_REVIEW", "ESCALATED", "RESOLVED", "CLOSED"];

export interface FilterValues {
  query: string;
  riskLevel: string;
  status: string;
}

interface FilterBarProps {
  filters: FilterValues;
  onChange: (filters: FilterValues) => void;
  placeholder?: string;
  riskLevels?: readonly string[];
  statusOptions?: readonly string[];
  showRisk?: boolean;
  showStatus?: boolean;
  statusLabel?: string;
}

export function FilterBar({
  filters,
  onChange,
  placeholder = "Alert, transaction, customer, reason",
  riskLevels = RISK_LEVELS,
  statusOptions = STATUSES,
  showRisk = true,
  showStatus = true,
  statusLabel = "Status"
}: FilterBarProps) {
  function updateFilter(field: keyof FilterValues, value: string): void {
    onChange({ ...filters, [field]: value });
  }

  return (
    <div className="filterBar">
      <label>
        Search
        <input
          value={filters.query}
          onChange={(event) => updateFilter("query", event.target.value)}
          placeholder={placeholder}
        />
      </label>
      {showRisk && (
        <label>
          Risk
          <select value={filters.riskLevel} onChange={(event) => updateFilter("riskLevel", event.target.value)}>
            {riskLevels.map((riskLevel) => (
              <option key={riskLevel} value={riskLevel}>{riskLevel}</option>
            ))}
          </select>
        </label>
      )}
      {showStatus && (
        <label>
          {statusLabel}
          <select value={filters.status} onChange={(event) => updateFilter("status", event.target.value)}>
            {statusOptions.map((status) => (
              <option key={status} value={status}>{status}</option>
            ))}
          </select>
        </label>
      )}
    </div>
  );
}
