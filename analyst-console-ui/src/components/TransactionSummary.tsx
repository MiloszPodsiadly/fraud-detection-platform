import { formatAmount } from "../utils/format.js";
import { EvidenceFields } from "./InvestigationPresentation.jsx";

interface TransactionSummaryProps {
  alert: {
    transactionId?: string | null;
    customerId?: string | null;
    transactionAmount?: unknown;
    merchantInfo?: {
      merchantName?: string | null;
      merchantId?: string | null;
      merchantCategoryCode?: string | null;
      channel?: string | null;
    } | null;
    deviceInfo?: { deviceId?: string | null; ipAddress?: string | null } | null;
    locationInfo?: { city?: string | null; countryCode?: string | null } | null;
    customerContext?: { segment?: string | null } | null;
  };
}

export function TransactionSummary({ alert }: TransactionSummaryProps) {
  return (
    <section className="subPanel">
      <h3>Transaction summary</h3>
      <EvidenceFields items={[
        { label: "Amount", value: formatAmount(alert.transactionAmount) },
        { label: "Transaction ID", value: identifierValue(alert.transactionId) },
        { label: "Customer ID", value: identifierValue(alert.customerId) },
        { label: "Merchant", value: alert.merchantInfo?.merchantName },
        { label: "Merchant ID", value: identifierValue(alert.merchantInfo?.merchantId) },
        { label: "Merchant category code", value: alert.merchantInfo?.merchantCategoryCode },
        { label: "Channel", value: alert.merchantInfo?.channel },
        { label: "Device ID", value: identifierValue(alert.deviceInfo?.deviceId) },
        { label: "IP address", value: alert.deviceInfo?.ipAddress },
        { label: "Location", value: [alert.locationInfo?.city, alert.locationInfo?.countryCode].filter(Boolean).join(", ") },
        { label: "Customer segment", value: alert.customerContext?.segment }
      ]} />
    </section>
  );
}

function identifierValue(value: string | null | undefined) {
  return value ? <code className="investigationIdentifier">{value}</code> : null;
}
