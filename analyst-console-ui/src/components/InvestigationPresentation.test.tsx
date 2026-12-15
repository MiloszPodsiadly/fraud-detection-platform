import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { EvidenceFields, InvestigationSection, InvestigationSectionNavigation, InvestigationTableViewport } from "./InvestigationPresentation.jsx";

describe("InvestigationPresentation", () => {
  it("provides native keyboard-operable section links and labeled sections", () => {
    render(
      <>
        <InvestigationSectionNavigation items={[{ id: "overview", label: "Overview" }]} />
        <InvestigationSection id="overview" title="Transaction overview">Verified data</InvestigationSection>
      </>
    );

    expect(screen.getByRole("navigation", { name: "Investigation sections" }).querySelector("a")).toHaveAttribute("href", "#overview");
    expect(screen.getByRole("region", { name: "Transaction overview" })).toHaveTextContent("Verified data");
  });

  it("distinguishes a numeric zero from missing evidence", () => {
    render(<EvidenceFields items={[
      { label: "Score", value: 0 },
      { label: "Merchant", value: null }
    ]} />);

    expect(screen.getByText("0")).toBeInTheDocument();
    expect(screen.getByText("Merchant").parentElement).toHaveTextContent("Not supplied");
  });

  it("makes horizontally constrained evidence tables keyboard reachable", () => {
    render(<InvestigationTableViewport label="Transaction evidence"><table><tbody><tr><td>Evidence</td></tr></tbody></table></InvestigationTableViewport>);
    expect(screen.getByRole("region", { name: "Transaction evidence" })).toHaveAttribute("tabindex", "0");
  });

  it("omits section navigation when no sections are available", () => {
    const { container } = render(<InvestigationSectionNavigation items={[]} />);
    expect(container.firstChild).toBeNull();
  });
});
