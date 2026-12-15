import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { InvestigationLayout } from "./InvestigationLayout.jsx";

describe("InvestigationLayout", () => {
  it("uses the full available column when no rail is supplied", () => {
    const { container } = render(
      <InvestigationLayout variant="decision-rail">
        <main className="detailsMain">Transaction evidence</main>
      </InvestigationLayout>
    );

    expect(container.querySelector(".investigationLayout")).toHaveAttribute("data-layout", "full-width");
    expect(screen.getByText("Transaction evidence")).toBeInTheDocument();
    expect(screen.queryByRole("complementary")).not.toBeInTheDocument();
  });

  it.each([
    ["decision-rail", "Decision actions"],
    ["context-rail", "Related evidence"]
  ] as const)("renders the %s only when it has content", (variant, label) => {
    const { container } = render(
      <InvestigationLayout variant={variant} railLabel={label} rail={<button type="button">Review</button>}>
        <main className="detailsMain">Investigation record</main>
      </InvestigationLayout>
    );

    expect(container.querySelector(".investigationLayout")).toHaveAttribute("data-layout", variant);
    expect(screen.getByRole("complementary", { name: label })).toContainElement(screen.getByRole("button", { name: "Review" }));
  });

  it("does not render a rail in the explicit full-width variant", () => {
    render(
      <InvestigationLayout variant="full-width" rail={<p>Optional context</p>}>
        <main>Read-only record</main>
      </InvestigationLayout>
    );

    expect(screen.queryByText("Optional context")).not.toBeInTheDocument();
  });
});
