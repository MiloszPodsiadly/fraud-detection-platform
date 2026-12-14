interface RiskIntelligenceGlobeFailureFallbackProps {
  onRetry: () => void;
}

export function RiskIntelligenceGlobePlaceholder() {
  return (
    <section className="riskGlobe" aria-labelledby="risk-globe-title" aria-busy="true">
      <div
        className="riskGlobeVisual isStatic"
        role="img"
        aria-label="Illustrative three-dimensional network sphere. It contains no live operational or customer data."
      >
        <StaticRiskGlobeArtwork />
        <div className="riskGlobeAnnotation" aria-hidden="true">
          <span />
          <span>Network illustration</span>
        </div>
      </div>
      <div className="riskGlobeFooter">
        <div>
          <h2 id="risk-globe-title">A connected view of risk.</h2>
          <p>Illustrative geometry only. No live activity or customer information is displayed.</p>
        </div>
      </div>
      <p className="riskGlobeKeyboardHint" role="status">Preparing the local interactive illustration.</p>
    </section>
  );
}

export function RiskIntelligenceGlobeFailureFallback({ onRetry }: RiskIntelligenceGlobeFailureFallbackProps) {
  return (
    <section className="riskGlobe" aria-labelledby="risk-globe-title">
      <div
        className="riskGlobeVisual isStatic"
        role="img"
        aria-label="Illustrative three-dimensional network sphere. It contains no live operational or customer data."
      >
        <StaticRiskGlobeArtwork />
        <div className="riskGlobeAnnotation" aria-hidden="true">
          <span />
          <span>Network illustration</span>
        </div>
      </div>
      <div className="riskGlobeFooter">
        <div>
          <h2 id="risk-globe-title">A connected view of risk.</h2>
          <p>The interactive illustration is unavailable. Sign-in and workspace access remain available.</p>
        </div>
        <div className="riskGlobeControls" role="group" aria-label="Network illustration recovery">
          <button type="button" className="riskGlobeControl" onClick={onRetry}>Retry illustration</button>
        </div>
      </div>
      <p className="riskGlobeKeyboardHint" role="status">A local static illustration is shown.</p>
    </section>
  );
}

export function StaticRiskGlobeArtwork() {
  return (
    <svg className="riskGlobeFallback" viewBox="0 0 640 360" aria-hidden="true" focusable="false">
      <circle cx="320" cy="180" r="122" />
      <ellipse cx="320" cy="180" rx="126" ry="44" />
      <ellipse cx="320" cy="180" rx="54" ry="120" />
      <path d="m206 146 48-61 61 24 48-50 67 42 39-12M206 146l32 76 77-28 67 49 48-57 69 21M254 85l-16 137m77-113 0 85m48-135 19 184m48-142v85" />
      <g>
        <circle cx="206" cy="146" r="4" /><circle cx="254" cy="85" r="4" />
        <circle cx="315" cy="109" r="4" /><circle cx="363" cy="59" r="4" />
        <circle cx="430" cy="101" r="4" /><circle cx="469" cy="89" r="4" />
        <circle cx="238" cy="222" r="4" /><circle cx="315" cy="194" r="4" />
        <circle cx="382" cy="243" r="4" /><circle cx="430" cy="186" r="4" />
        <circle cx="499" cy="207" r="4" />
      </g>
    </svg>
  );
}
