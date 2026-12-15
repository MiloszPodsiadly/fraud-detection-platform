import type { ReactElement } from "react";

export function WorkQueueSkeletonRows(): ReactElement[] {
  return Array.from({ length: 5 }, (_, index) => (
    <tr className="skeletonRow" key={index}>
      {Array.from({ length: 10 }, (__, cellIndex) => (
        <td key={cellIndex}><span className="skeletonBlock" /></td>
      ))}
    </tr>
  ));
}

export function WorkQueueSkeletonCards(): ReactElement[] {
  return Array.from({ length: 3 }, (_, index) => (
    <div className="workQueueCard skeletonCard" key={index}>
      <span className="skeletonBlock" />
      <span className="skeletonBlock" />
      <span className="skeletonBlock" />
    </div>
  ));
}
