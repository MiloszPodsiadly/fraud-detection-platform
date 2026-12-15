import { fireEvent, render, screen, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { AlertScoringEvidence, ReasonCodeReference } from "./AlertScoringEvidence.jsx";

describe("AlertScoringEvidence", () => {
  it("shows structured evidence, keeps full raw maps collapsed, and does not render identifiers as links", () => {
    const ids = Array.from({ length: 30 }, (_, index) => `transaction-${index}`);
    render(
      <AlertScoringEvidence
        featureSnapshot={{
          recentTransactionCount: 30,
          recentTransactionCountWindow: "PT1M",
          recentAmountSumWindow: "PT1M",
          recentAmountSumPln: 21000,
          currentTransactionAmountPln: 1000,
          rapidTransferTransactionIds: ids,
          transactionVelocityPerMinute: 30,
          currency: "EUR"
        }}
        scoreDetails={{
          rulesInputVersion: "v2",
          baseScore: 0.05,
          finalScore: 0.65,
          riskLevel: "HIGH",
          rapidPln20kBurstRulesV2Weight: 0.65
        }}
      />
    );

    expect(screen.getByText("Observed activity")).toBeInTheDocument();
    expect(screen.getByText("Amount activity")).toBeInTheDocument();
    expect(screen.getByText("21,000.00 PLN")).toBeInTheDocument();
    expect(screen.getByText("1,000.00 PLN")).toBeInTheDocument();
    expect(screen.getByText("Transaction currency").parentElement).toHaveTextContent("EUR");
    expect(screen.getByText(/Showing 25 of 30 supplied identifiers/)).toBeInTheDocument();
    expect(screen.queryByText("transaction-29")).not.toBeInTheDocument();
    expect(screen.queryByRole("link", { name: /transaction-/i })).not.toBeInTheDocument();
    expect(screen.getByText("Recorded rule weights")).toBeInTheDocument();
    expect(screen.getByText("Rapid PLN 20K burst weight").parentElement).toHaveTextContent("not shown as an isolated score contribution");

    const details = screen.getAllByText(/Technical evidence \/ Raw payload/);
    expect(details).toHaveLength(2);
    expect(details[0].closest("details")).not.toHaveAttribute("open");
    expect(screen.queryByText(/transaction-29/)).not.toBeInTheDocument();

    fireEvent.click(details[0]);

    const raw = screen.getByLabelText("Feature snapshot raw JSON");
    expect(raw).toHaveTextContent('"transaction-29"');
    expect(raw.closest("details")).toHaveAttribute("open");
  });

  it("handles missing and unsupported score versions without adding inferred labels", () => {
    render(<AlertScoringEvidence featureSnapshot={{ futureFeature: 100 }} scoreDetails={{ rulesInputVersion: "v9", finalScore: 0.95 }} />);

    expect(screen.getByText("No current-contract feature fields are recognized.")).toBeInTheDocument();
    expect(screen.getByText(/Score details version.*v9.*no structured display adapter/)).toBeInTheDocument();
    expect(screen.queryByText("Final recorded score")).not.toBeInTheDocument();
    expect(screen.queryByText("0.95")).not.toBeInTheDocument();
  });

  it("renders canonical reason-code descriptions, safe fallback codes and non-confirmation language", () => {
    render(<ReasonCodeReference reasonCodes={["DEVICE_NOVELTY", "NEW_RULE_CODE", "<img src=x onerror=alert(1)>"]} />);

    expect(screen.getByText("Device novelty")).toBeInTheDocument();
    expect(screen.getByText("Device context differed from previously observed customer behavior.")).toBeInTheDocument();
    expect(screen.getByText("NEW_RULE_CODE")).toBeInTheDocument();
    expect(screen.getByText("<img src=x onerror=alert(1)>")).toBeInTheDocument();
    expect(document.querySelector("img")).toBeNull();
    expect(screen.getByText(/do not confirm fraud or determine an analyst decision or case outcome/)).toBeInTheDocument();
  });

  it("bounds reason-code cards and reports the total", () => {
    const reasonCodes = Array.from({ length: 40 }, (_, index) => `UNMAPPED_${index}`);
    render(<ReasonCodeReference reasonCodes={reasonCodes} />);

    const list = screen.getByRole("list", { name: "Recorded reason-code descriptions" });
    expect(within(list).getAllByRole("listitem")).toHaveLength(32);
    expect(screen.getByRole("status")).toHaveTextContent("Showing the first 32 of 40 reason codes");
  });
});
