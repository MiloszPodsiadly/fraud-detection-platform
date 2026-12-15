interface PaginationControlsProps {
  page: number;
  size: number;
  totalPages: number;
  totalElements: number;
  totalElementsCapped?: boolean;
  label?: string;
  totalLabel?: string;
  pageSizeOptions?: readonly number[];
  onPageChange: (page: number) => void;
  onSizeChange: (size: number) => void;
}

export function PaginationControls({
  page,
  size,
  totalPages,
  totalElements,
  totalElementsCapped = false,
  label = "transactions",
  totalLabel = "total",
  pageSizeOptions = [10, 25, 50, 100],
  onPageChange,
  onSizeChange
}: PaginationControlsProps) {
  const safeTotalPages = Math.max(totalPages || 0, 1);
  const canGoPrevious = page > 0;
  const canGoNext = page + 1 < safeTotalPages;

  return (
    <div className="paginationBar">
      <div>
        <strong>{totalElementsCapped ? `${totalElements.toLocaleString()}+` : totalElements.toLocaleString()}</strong>
        <span> {totalElementsCapped ? `${label} (display limit)` : `${totalLabel} ${label}`}</span>
      </div>
      <div className="paginationActions">
        <label className="pageSizeControl">
          Page size
          <select value={size} onChange={(event) => onSizeChange(Number(event.target.value))}>
            {pageSizeOptions.map((option) => (
              <option key={option} value={option}>{option}</option>
            ))}
          </select>
        </label>
        <button className="secondaryButton" type="button" disabled={!canGoPrevious} onClick={() => onPageChange(page - 1)}>
          Previous
        </button>
        <span className="pageIndicator">Page {page + 1} of {safeTotalPages}</span>
        <button className="secondaryButton" type="button" disabled={!canGoNext} onClick={() => onPageChange(page + 1)}>
          Next
        </button>
      </div>
    </div>
  );
}
