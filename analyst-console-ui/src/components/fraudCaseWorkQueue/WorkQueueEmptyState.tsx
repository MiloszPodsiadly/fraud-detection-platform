import type { ReactElement } from "react";

export function WorkQueueEmptyState(): ReactElement {
  return (
    <div className="statePanel workQueueEmptyState">
      <h3>No cases match the current queue view.</h3>
      <p>Adjust filters or refresh from the first slice.</p>
    </div>
  );
}
