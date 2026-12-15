import { lazy, Suspense, useMemo } from "react";
import { LandingThemeControl } from "../landing/LandingThemeControl.js";
import "../landing/landing.css";
import "../landing/globe/globe.css";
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

const authMessages = {
  "sign-in": { title: "Sign in to continue", description: null },
  checking: {
    title: "Checking your sign-in",
    description: "Please wait while we confirm your identity with the configured provider."
  },
  expired: {
    title: "Your session has expired",
    description: "Sign in again with your configured identity provider to continue to the analyst workspace."
  },
  "provider-error": {
    title: "We couldn't verify your sign-in",
    description: "The identity provider could not confirm an active session. Check the provider connection, then try again."
  },
  "callback-error": {
    title: "Sign-in wasn't completed",
    description: "The identity provider did not complete this sign-in. Start a new sign-in attempt to continue."
  }
};

const pendingLabel = "Redirecting to sign in…";

function AuthenticationActions({
  status,
  actionLabel,
  providerConfigured,
  actionPending = false,
  actionError,
  onSignIn,
  onRetry
}: PublicAuthenticationPageProps) {
  const { title, description } = authMessages[status];
  const checking = status === "checking";
  const failed = status === "provider-error" || status === "callback-error";
  const canRetry = onRetry && (status === "provider-error" || status === "expired");
  const signInLabel = !providerConfigured
    ? "Sign-in is not configured"
    : status === "expired" || status === "callback-error"
      ? actionLabel.replace(/^Sign in/i, "Sign in again")
      : status === "sign-in" && !actionError ? "Access platform" : actionLabel;
  const redirecting = providerConfigured && actionPending;
  const describedBy = [
    actionError && "public-auth-error",
    !providerConfigured && "public-auth-config",
    description && "public-auth-description",
    "public-auth-permissions"
  ].filter(Boolean).join(" ");

  return (
    <section className="publicAuthSignIn" aria-labelledby="public-auth-sign-in-title">
      <h2 id="public-auth-sign-in-title" className={status === "sign-in" ? "srOnly" : undefined}>{title}</h2>
      {description && (
        <p id="public-auth-description" className="publicAuthDescription" role={failed ? "alert" : "status"}>
          {checking && <span className="publicAuthProgressSpinner" aria-hidden="true" />}
          {description}
        </p>
      )}
      {!checking && (
        <div className="publicAuthActions">
          <button
            type="button"
            className="primaryButton publicAuthPrimaryAction"
            onClick={onSignIn}
            disabled={!providerConfigured || actionPending}
            aria-busy={redirecting}
            aria-describedby={describedBy}
          >
            <span className="publicAuthActionLabel" data-alternate-label={redirecting ? signInLabel : pendingLabel}>
              <span>{redirecting ? pendingLabel : signInLabel}</span>
            </span>
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"
              strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false">
              <path d="M4 12h16m-7-7 7 7-7 7" />
            </svg>
          </button>
          {canRetry && (
            <button type="button" className="secondaryButton" onClick={onRetry}
              aria-describedby="public-auth-description" disabled={actionPending}>
              Check sign-in again
            </button>
          )}
        </div>
      )}
      <span className="srOnly" aria-live="polite">{redirecting && pendingLabel}</span>
      {!providerConfigured && !checking && (
        <p id="public-auth-config" className="publicAuthConfigurationHint" role="status">
          Ask your administrator to configure the identity provider for this application.
        </p>
      )}
      {actionError && <p id="public-auth-error" className="publicAuthError" role="alert">{actionError}</p>}
      {providerConfigured && (
        <p className="publicAuthSecurityNote">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true">
            <rect x="4" y="10" width="16" height="12" rx="2" />
            <path d="M7 10V7a5 5 0 0 1 10 0v3m-5 4v4" />
          </svg>
          Secure access · Organization authentication
        </p>
      )}
      <p id="public-auth-permissions" className="srOnly">
        Access is subject to your assigned role and workspace permissions.
      </p>
    </section>
  );
}

export function PublicAuthenticationPage(props: PublicAuthenticationPageProps) {
  const RiskIntelligenceGlobe = useMemo(() => lazy(() => import("./RiskIntelligenceGlobe.js")
    .then(({ RiskIntelligenceGlobe: Component }) => ({ default: Component }))), []);

  return (
    <div className="publicAuthPage">
      <svg className="publicAuthAtmosphere" aria-hidden="true" viewBox="0 0 1600 900" preserveAspectRatio="none">
        <defs>
          <linearGradient id="landing-ribbon" x1="0%" y1="0%" x2="20%" y2="100%">
            <stop stopColor="currentColor" stopOpacity="0" />
            <stop offset=".72" stopColor="currentColor" stopOpacity=".14" />
            <stop offset="1" stopColor="currentColor" stopOpacity=".66" />
          </linearGradient>
        </defs>
        <g fill="url(#landing-ribbon)">
          <path d="M0 0H450C276 98 105 121 0 160Z" />
          <path d="M0 0H265Q94 46 0 158Z" />
          <path d="M1060 666C1370 520 1400 362 1600 270V416C1420 477 1500 632 1060 666Z" />
          <path d="M1080 668Q1400 645 1600 490V560Q1430 696 1080 668Z" />
          <path d="M380 900Q630 735 1060 704Q720 762 515 900Z" />
          <path d="M1000 900Q1410 876 1600 719V782Q1475 853 1270 900Z" />
        </g>
      </svg>
      <LandingThemeControl />

      <main className="publicAuthMain" aria-labelledby="public-auth-title">
        <section className="publicAuthIntro" aria-label="Workspace information">
          <div className="publicAuthBrand">
            <span className="publicAuthBrandMark" aria-hidden="true"><ProductBrandMark /></span>
            <strong className="publicAuthBrandCopy">Fraud Detection Platform</strong>
          </div>
          <h1 id="public-auth-title">
            <span>Financial risk.</span>{" "}
            <span>Intelligence</span>{" "}
            <span className="publicAuthAccent">in action.</span>
          </h1>
          <p className="publicAuthIntroCopy">
            An event-driven platform for transaction monitoring, explainable risk scoring and fraud investigation.
          </p>
          <ul className="publicAuthFeatures" aria-label="Platform capabilities">
            <li>
              <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M2 21V11h4v10zm8 0V3h4v18zm8 0V7h4v14z" /></svg>
              Monitoring
            </li>
            <li>
              <svg viewBox="0 0 24 24" aria-hidden="true">
                <path d="m6 6 12 12M6 18 18 6" />
                <circle cx="4.5" cy="4.5" r="3" /><circle cx="19.5" cy="4.5" r="3" />
                <circle cx="4.5" cy="19.5" r="3" /><circle cx="19.5" cy="19.5" r="3" />
              </svg>
              Risk scoring
            </li>
            <li>
              <svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="10" cy="10" r="8" /><path d="m16 16 6 6" /></svg>
              Investigation
            </li>
          </ul>
          <AuthenticationActions {...props} />
        </section>

        <div className="publicAuthHero">
          <GlobeRendererErrorBoundary>
            <Suspense fallback={<RiskIntelligenceGlobePlaceholder />}>
              <RiskIntelligenceGlobe />
            </Suspense>
          </GlobeRendererErrorBoundary>
        </div>
      </main>
    </div>
  );
}
