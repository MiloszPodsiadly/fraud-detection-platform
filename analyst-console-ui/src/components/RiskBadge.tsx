export function RiskBadge({ riskLevel }: { riskLevel?: string | null }) {
  const level = riskLevel || "UNKNOWN";
  return <span className={`riskBadge risk${level}`}>{level}</span>;
}
