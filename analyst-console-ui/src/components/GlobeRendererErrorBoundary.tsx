import { Component } from "react";
import type { ReactNode } from "react";
import { RiskIntelligenceGlobeFailureFallback } from "./RiskIntelligenceGlobeFallback.js";

interface GlobeRendererErrorBoundaryProps {
  children: ReactNode;
  onRetry: () => void;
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
    if (this.state.failed) {
      return <RiskIntelligenceGlobeFailureFallback onRetry={this.props.onRetry} />;
    }
    return this.props.children;
  }
}
