import { formatAmount } from "../utils/format.js";

interface TransactionSummaryProps {
  alert: {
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
      <div className="summaryGrid">
        <SummaryItem label="Amount" value={formatAmount(alert.transactionAmount)} />
        <SummaryItem label="Merchant" value={alert.merchantInfo?.merchantName || alert.merchantInfo?.merchantId} />
        <SummaryItem label="MCC" value={alert.merchantInfo?.merchantCategoryCode} />
        <SummaryItem label="Channel" value={alert.merchantInfo?.channel} />
        <SummaryItem label="Device" value={alert.deviceInfo?.deviceId} />
        <SummaryItem label="IP address" value={alert.deviceInfo?.ipAddress} />
        <SummaryItem label="Location" value={[alert.locationInfo?.city, alert.locationInfo?.countryCode].filter(Boolean).join(", ")} />
        <SummaryItem label="Segment" value={alert.customerContext?.segment} />
      </div>
    </section>
  );
}

function SummaryItem({ label, value }: { label: string; value: string | null | undefined }) {
  return (
    <div className="summaryItem">
      <span>{label}</span>
      <strong>{value || "Not supplied"}</strong>
    </div>
  );
}
