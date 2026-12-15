import { Component } from "react";
import type { ReactNode } from "react";
import { RiskIntelligenceGlobePlaceholder } from "./RiskIntelligenceGlobeFallback.js";

interface GlobeRendererErrorBoundaryProps {
  children: ReactNode;
}

interface GlobeRendererErrorBoundaryState {
  failed: boolean;
}

export class GlobeRendererErrorBoundary extends Component<
  GlobeRendererErrorBoundaryProps,
  GlobeRendererErrorBoundaryState
> {
  state: GlobeRendererErrorBoundaryState = { failed: false };

  static getDerivedStateFromError(): GlobeRendererErrorBoundaryState {
    return { failed: true };
  }

  render() {
    return this.state.failed ? <RiskIntelligenceGlobePlaceholder /> : this.props.children;
  }
}
