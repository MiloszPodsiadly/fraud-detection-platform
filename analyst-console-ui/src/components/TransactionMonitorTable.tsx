import { formatAmount, formatDateTime, formatScore } from "../utils/format.js";
import { RiskBadge } from "./RiskBadge.jsx";
import { merchantDisplayValue } from "../transactions/merchantDisplay.js";
import { alertRecommendationPresentation } from "../transactions/alertRecommendationPresentation.js";
import { isScoringOccurrenceToken } from "../transactions/transactionOccurrence.js";
import type { ScoredTransactionRow } from "../transactions/transactionDetailContract.js";

interface Props {
  transactions: readonly ScoredTransactionRow[];
  onOpenTransaction?: (transactionId: string, scoringOccurrenceToken: string) => void;
}

export function TransactionMonitorTable({
  transactions,
  onOpenTransaction
}: Props) {
  return (
    <div className="tableWrap">
      <table className="alertTable">
        <thead>
          <tr>
            <th>Risk</th>
            <th>Transaction</th>
            <th>Merchant</th>
            <th>Amount</th>
            <th>Alert recommendation</th>
            <th>Scored</th>
            <th className="numericCell">Score</th>
            <th>Detail</th>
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
                  <td>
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
    </div>
  );
}
