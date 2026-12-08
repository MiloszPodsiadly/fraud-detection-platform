import type { ReactNode } from "react";

export function FraudCaseReadSurfaceLayout({ children }: { children: ReactNode }) {
  return (
    <div
      className="fraudCaseReadSurfaceLayout"
      data-testid="fraud-case-read-surface-layout"
      aria-label="Read-only investigation context"
    >
      {children}
    </div>
  );
}
