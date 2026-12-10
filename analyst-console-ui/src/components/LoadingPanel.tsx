export function LoadingPanel({ label }: { label: string }) {
  return (
    <div className="statePanel" aria-live="polite">
      <div className="spinner" />
      <p>{label}</p>
    </div>
  );
}
