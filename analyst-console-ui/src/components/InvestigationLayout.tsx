import { Children, isValidElement } from "react";
import type { ReactNode } from "react";

export type InvestigationLayoutVariant = "full-width" | "decision-rail" | "context-rail";

interface InvestigationLayoutProps {
  children: ReactNode;
  variant?: InvestigationLayoutVariant;
  rail?: ReactNode;
  railLabel?: string;
  className?: string;
}

export function InvestigationLayout({
  children,
  variant = "full-width",
  rail,
  railLabel,
  className
}: InvestigationLayoutProps) {
  const railProvided = rail !== null && rail !== undefined && rail !== false;
  const railAlreadyInChildren = Children.toArray(children).some((child) =>
    isValidElement<{ className?: string }>(child)
    && (child.type === "aside" || child.props.className?.split(/\s+/).includes("decisionRail"))
  );
  const hasRail = variant !== "full-width" && (railProvided || railAlreadyInChildren);
  const layoutVariant = hasRail ? variant : "full-width";
  const classes = ["detailsLayout", "investigationLayout", className].filter(Boolean).join(" ");

  return (
    <section className={classes} data-layout={layoutVariant}>
      {children}
      {hasRail && railProvided && (
        <aside className={`panel decisionRail investigationRail investigationRail--${variant}`} aria-label={railLabel}>
          {rail}
        </aside>
      )}
    </section>
  );
}
