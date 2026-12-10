import { ThemePreferenceControl } from "../design-system/theme.js";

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
          <span className="publicAuthBrandMark" aria-hidden="true">FDP</span>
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
          <h1 id="public-auth-title">A clear view of the work that matters.</h1>
          <p className="publicAuthIntroCopy">
            Review operational intelligence through the resources your organization has authorized for your account.
          </p>
          <svg className="publicAuthIllustration" viewBox="0 0 640 360" aria-hidden="true" focusable="false">
            <path d="m84 166 112-88 112 56 116-72 120 54 44-68" />
            <path d="m84 166 106 88 118-120 112 94 124-112 44 108" />
            <path d="m196 78-6 176m118-120 4 120m112-192 0 286m120-232 0 118" />
            <circle cx="84" cy="166" r="7" />
            <circle cx="196" cy="78" r="7" />
            <circle cx="190" cy="254" r="7" />
            <circle cx="308" cy="134" r="7" />
            <circle cx="308" cy="254" r="7" />
            <circle cx="424" cy="62" r="7" />
            <circle cx="420" cy="228" r="7" />
            <circle cx="544" cy="116" r="7" />
            <circle cx="588" cy="224" r="7" />
            <circle cx="588" cy="48" r="7" />
          </svg>
          <p className="publicAuthBoundaryNote">
            Access is checked for each workspace and action. Sign-in does not grant additional permissions.
          </p>
        </section>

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
      </main>
    </div>
  );
}
