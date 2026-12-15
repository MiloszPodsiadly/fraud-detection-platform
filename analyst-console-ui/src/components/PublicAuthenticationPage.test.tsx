import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { PublicAuthenticationPage } from "./PublicAuthenticationPage.js";

const globe = vi.hoisted(() => vi.fn());
vi.mock("./RiskIntelligenceGlobe.js", () => ({ RiskIntelligenceGlobe: globe }));

const defaults = {
  status: "sign-in",
  actionLabel: "Sign in with OIDC",
  providerConfigured: true,
  onSignIn: vi.fn(),
  onRetry: vi.fn()
} as const;

function actions(name = "Sign in to continue") {
  return within(screen.getByRole("region", { name }));
}

describe("PublicAuthenticationPage", () => {
  afterEach(() => {
    vi.restoreAllMocks();
    vi.clearAllMocks();
    globe.mockReset();
  });

  it("introduces the product once and keeps one provider action available during globe loading", () => {
    globe.mockImplementation(() => { throw new Promise(() => {}); });
    render(<PublicAuthenticationPage {...defaults} actionLabel="Continue with organization sign-in" />);

    expect(screen.getAllByText("Fraud Detection Platform")).toHaveLength(1);
    expect(screen.getByRole("heading", { level: 1, name: "Financial risk. Intelligence in action." })).toBeVisible();
    expect(screen.getByText("An event-driven platform for transaction monitoring, explainable risk scoring and fraud investigation.")).toBeVisible();
    expect(screen.queryByText(/identity verification|access is checked|fraud operations/i)).not.toBeInTheDocument();
    expect(document.querySelector(".riskGlobeFallback")).toBeInTheDocument();
    expect(actions().getAllByRole("button")).toHaveLength(1);
    const features = screen.getByRole("list", { name: "Platform capabilities" });
    expect(within(features).getAllByRole("listitem").map(item => item.textContent.trim()))
      .toEqual(["Monitoring", "Risk scoring", "Investigation"]);
    expect(screen.getByText("Secure access · Organization authentication")).toBeVisible();
    const signIn = actions().getByRole("button", { name: "Access platform" });
    expect(signIn).toHaveAccessibleDescription("Access is subject to your assigned role and workspace permissions.");
    fireEvent.click(signIn);
    expect(defaults.onSignIn).toHaveBeenCalledTimes(1);
    expect(defaults.onRetry).not.toHaveBeenCalled();
  });

  it("announces identity verification without offering premature actions", () => {
    render(<PublicAuthenticationPage {...defaults} status="checking" />);

    const checking = actions("Checking your sign-in");
    expect(checking.getByRole("heading")).not.toHaveClass("srOnly");
    expect(checking.getByRole("status")).toHaveTextContent(/confirm your identity/);
    expect(checking.queryByRole("button")).not.toBeInTheDocument();
  });

  it.each([
    ["expired", "Your session has expired", "status", "Sign in again with OIDC"],
    ["provider-error", "We couldn't verify your sign-in", "alert", "Sign in with OIDC"]
  ] as const)("associates the %s explanation with both allowed actions", (status, title, role, label) => {
    render(<PublicAuthenticationPage {...defaults} status={status} />);

    const recovery = actions(title);
    expect(recovery.getByRole("heading")).not.toHaveClass("srOnly");
    const explanation = recovery.getByRole(role);
    const retry = recovery.getByRole("button", { name: "Check sign-in again" });
    expect(retry).toHaveAccessibleDescription(explanation.textContent);
    expect(recovery.getByRole("button", { name: label }).getAttribute("aria-describedby")?.split(" ")).toContain(explanation.id);
    fireEvent.click(retry);
    expect(defaults.onRetry).toHaveBeenCalledTimes(1);
    expect(defaults.onSignIn).not.toHaveBeenCalled();
  });

  it("offers a new sign-in after a callback failure even if the renderer throws", async () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    globe.mockImplementation(() => { throw new Error("Renderer unavailable"); });
    render(<PublicAuthenticationPage {...defaults} status="callback-error" />);

    await waitFor(() => expect(globe).toHaveBeenCalled());
    expect(document.querySelector(".riskGlobeFallback")).toBeInTheDocument();
    expect(screen.getAllByRole("button")).toHaveLength(1);
    const callback = actions("Sign-in wasn't completed");
    expect(callback.getByRole("alert")).toHaveTextContent("Start a new sign-in attempt");
    expect(callback.queryByRole("button", { name: "Check sign-in again" })).not.toBeInTheDocument();
    fireEvent.click(callback.getByRole("button", { name: "Sign in again with OIDC" }));
    expect(defaults.onSignIn).toHaveBeenCalledTimes(1);
    expect(defaults.onRetry).not.toHaveBeenCalled();
  });

  it("connects configuration guidance to a disabled sign-in", () => {
    render(<PublicAuthenticationPage {...defaults} providerConfigured={false} />);

    const signIn = actions().getByRole("button", { name: "Sign-in is not configured" });
    expect(signIn).toBeDisabled();
    expect(signIn).toHaveAccessibleDescription(/Ask your administrator to configure the identity provider/);
    fireEvent.click(signIn);
    expect(defaults.onSignIn).not.toHaveBeenCalled();
  });

  it("announces a pending redirect, blocks both actions and associates a recoverable error", () => {
    const { rerender } = render(<PublicAuthenticationPage {...defaults} status="expired" actionPending />);

    const recovery = actions("Your session has expired");
    const signIn = recovery.getByRole("button", { name: "Redirecting to sign in…" });
    expect(signIn).toHaveAttribute("aria-busy", "true");
    expect(recovery.getByText("Redirecting to sign in…", { selector: '[aria-live="polite"]' })).toBeInTheDocument();
    for (const button of recovery.getAllByRole("button")) {
      expect(button).toBeDisabled();
      fireEvent.click(button);
    }
    expect(defaults.onSignIn).not.toHaveBeenCalled();
    expect(defaults.onRetry).not.toHaveBeenCalled();

    rerender(<PublicAuthenticationPage {...defaults} status="expired" actionError="The sign-in redirect could not be started." />);
    expect(recovery.getByRole("alert")).toHaveTextContent("The sign-in redirect could not be started.");
    expect(signIn).toHaveAccessibleDescription(/The sign-in redirect could not be started/);
    expect(signIn).toBeEnabled();
    expect(recovery.getByRole("button", { name: "Check sign-in again" })).toBeEnabled();
  });
});
