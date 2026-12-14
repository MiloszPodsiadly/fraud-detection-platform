import { lazy, Suspense, useMemo, useState } from "react";
import { ThemePreferenceControl } from "../design-system/theme.js";
import { GlobeRendererErrorBoundary } from "./GlobeRendererErrorBoundary.js";
import { ProductBrandMark } from "./ProductBrandMark.js";
import { RiskIntelligenceGlobePlaceholder } from "./RiskIntelligenceGlobeFallback.js";

export type PublicAuthenticationStatus = "checking" | "sign-in" | "expired" | "provider-error" | "callback-error";

interface PublicAuthenticationPageProps {
  status: PublicAuthenticationStatus;
  actionLabel: string;
  providerConfigured: boolean;
  actionPending?: boolean;
  actionError?: string | null;
  onSignIn: () => void;
  onRetry?: () => void;
}

export function PublicAuthenticationPage({
  status,
  actionLabel,
  providerConfigured,
  actionPending = false,
  actionError,
  onSignIn,
  onRetry
}: PublicAuthenticationPageProps) {
  const [globeAttempt, setGlobeAttempt] = useState(0);
  const RiskIntelligenceGlobe = useMemo(() => lazy(() => import("./RiskIntelligenceGlobe.js")
    .then(({ RiskIntelligenceGlobe: Component }) => ({ default: Component }))), [globeAttempt]);
  const checking = status === "checking";
  const title = status === "checking"
    ? "Checking your sign-in"
    : status === "expired"
      ? "Your session has expired"
      : status === "provider-error"
        ? "We couldn't verify your sign-in"
        : status === "callback-error"
          ? "Sign-in wasn't completed"
          : "Sign in to continue";
  const description = status === "checking"
    ? "Please wait while we confirm your identity with the configured provider."
    : status === "expired"
      ? "Sign in again with your configured identity provider to continue to the analyst workspace."
      : status === "provider-error"
        ? "The identity provider could not confirm an active session. Check the provider connection, then try again."
        : status === "callback-error"
          ? "The identity provider did not complete this sign-in. Start a new sign-in attempt to continue."
          : "Use your configured identity provider to access the resources available to your analyst account.";
  const canRetry = Boolean(onRetry) && (status === "provider-error" || status === "expired");
  const buttonLabel = !providerConfigured
    ? "Sign-in is not configured"
    : actionPending
      ? "Redirecting to sign in…"
      : status === "expired" || status === "callback-error"
        ? actionLabel.replace(/^Sign in/i, "Sign in again")
        : actionLabel;

  return (
    <div className="publicAuthPage" aria-busy={checking || actionPending}>
      <header className="publicAuthHeader">
        <div className="publicAuthBrand">
          <span className="publicAuthBrandMark" aria-hidden="true"><ProductBrandMark /></span>
          <span className="publicAuthBrandCopy">
            <strong>Fraud Detection Platform</strong>
            <small>Analyst workspace</small>
          </span>
        </div>
        <ThemePreferenceControl />
      </header>

      <main className="publicAuthMain" aria-labelledby="public-auth-title">
        <section className="publicAuthIntro" aria-label="Workspace information">
          <p className="publicAuthEyebrow">FRAUD OPERATIONS</p>
          <h1 id="public-auth-title">Financial risk.<br />Intelligence in action.</h1>
          <p className="publicAuthIntroCopy">
            An event-driven platform for transaction monitoring, explainable risk scoring, fraud investigation and operational oversight.
          </p>
          <ul className="publicAuthCapabilities" aria-label="Platform capabilities">
            <li>Transaction monitoring</li>
            <li>Risk intelligence</li>
            <li>Fraud investigation</li>
          </ul>
          <p className="publicAuthBoundaryNote">
            Access is checked for each workspace and action. Sign-in does not grant additional permissions.
          </p>

          <section className="publicAuthCard" aria-labelledby="public-auth-card-title">
            <p className="publicAuthCardEyebrow">IDENTITY VERIFICATION</p>
            <div className={`publicAuthStatusMark${checking ? " isChecking" : ""}`} aria-hidden="true">
              {checking ? <span /> : status === "sign-in" ? "→" : "!"}
            </div>
            <h2 id="public-auth-card-title">{title}</h2>
            <p className="publicAuthDescription" role={status === "provider-error" || status === "callback-error" ? "alert" : undefined}>
              {description}
            </p>
            {!checking && (
              <div className="publicAuthActions">
                <button
                  type="button"
                  className="primaryButton publicAuthPrimaryAction"
                  onClick={onSignIn}
                  disabled={!providerConfigured || actionPending}
                >
                  {buttonLabel}
                </button>
                {canRetry && (
                  <button type="button" className="secondaryButton" onClick={onRetry} disabled={actionPending}>
                    Check sign-in again
                  </button>
                )}
              </div>
            )}
            {!providerConfigured && !checking && (
              <p className="publicAuthConfigurationHint" role="status">
                Ask your administrator to configure the identity provider for this application.
              </p>
            )}
            {actionError && <p className="publicAuthError" role="alert">{actionError}</p>}
            {checking && <p className="publicAuthProgress" role="status">Verifying identity…</p>}
            <p className="publicAuthSecurityNote">Your access remains subject to your assigned role and workspace permissions.</p>
          </section>
        </section>

        <div className="publicAuthHero">
          <GlobeRendererErrorBoundary key={globeAttempt} onRetry={() => setGlobeAttempt((attempt) => attempt + 1)}>
            <Suspense fallback={<RiskIntelligenceGlobePlaceholder />}>
              <RiskIntelligenceGlobe />
            </Suspense>
          </GlobeRendererErrorBoundary>
        </div>
      </main>
    </div>
  );
}
