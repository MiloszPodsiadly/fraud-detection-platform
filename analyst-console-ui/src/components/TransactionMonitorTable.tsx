import { formatAmount, formatDateTime, formatScore } from "../utils/format.js";
import { RiskBadge } from "./RiskBadge.jsx";
import { merchantDisplayValue } from "../transactions/merchantDisplay.js";
import { alertRecommendationPresentation } from "../transactions/alertRecommendationPresentation.js";
import { isScoringOccurrenceToken } from "../transactions/transactionOccurrence.js";
import type { ScoredTransactionRow } from "../transactions/transactionDetailContract.js";
import { InvestigationTableViewport } from "./InvestigationPresentation.jsx";

interface Props {
  transactions: readonly ScoredTransactionRow[];
  onOpenTransaction?: (transactionId: string, scoringOccurrenceToken: string) => void;
}

export function TransactionMonitorTable({
  transactions,
  onOpenTransaction
}: Props) {
  return (
    <InvestigationTableViewport label="Scored transaction results">
      <table className="alertTable">
        <caption>Scored transaction occurrences</caption>
        <thead>
          <tr>
            <th scope="col">Risk</th>
            <th scope="col">Transaction</th>
            <th scope="col">Merchant</th>
            <th scope="col">Amount</th>
            <th scope="col">Alert recommendation</th>
            <th scope="col">Scored at</th>
            <th scope="col" className="numericCell">Score</th>
            <th scope="col">Details</th>
          </tr>
        </thead>
        <tbody>
          {transactions.map((transaction) => {
            const recommendation = alertRecommendationPresentation(transaction.alertRecommended);
            const occurrenceToken = isScoringOccurrenceToken(transaction.scoringOccurrenceToken)
              ? transaction.scoringOccurrenceToken
              : null;
            return (
                <tr key={`${transaction.transactionId}:${occurrenceToken || "occurrence-unavailable"}`}>
                  <td><RiskBadge riskLevel={transaction.riskLevel} /></td>
                  <td className="transactionTableIdentity">
                    <strong>{transaction.transactionId}</strong>
                    <span>{transaction.customerId}</span>
                  </td>
                  <td>
                    <strong>{merchantDisplayValue(transaction.merchantInfo, "merchantName")
                      || merchantDisplayValue(transaction.merchantInfo, "merchantId") || "Unknown merchant"}</strong>
                    <span>{merchantDisplayValue(transaction.merchantInfo, "channel") || "Unknown channel"}</span>
                  </td>
                  <td>{formatAmount(transaction.transactionAmount)}</td>
                  <td>
                    <span className={`classificationPill ${recommendation.className}`}>
                      {recommendation.label}
                    </span>
                  </td>
                  <td>{formatDateTime(transaction.scoredAt)}</td>
                  <td className="numericCell">{formatScore(transaction.fraudScore)}</td>
                  <td>
                    {typeof onOpenTransaction === "function" && occurrenceToken ? (
                      <button
                        className="secondaryButton compactButton"
                        type="button"
                        aria-label={`Details for transaction ${transaction.transactionId}`}
                        data-detail-origin={`transaction-${transaction.transactionId}`}
                        onClick={() => onOpenTransaction(transaction.transactionId, occurrenceToken)}
                      >
                        Details
                      </button>
                    ) : <span className="mutedText">Occurrence reference unavailable</span>}
                  </td>
                </tr>
            );
          })}
        </tbody>
      </table>
    </InvestigationTableViewport>
  );
}
