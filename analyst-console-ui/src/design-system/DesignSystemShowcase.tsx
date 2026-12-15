import { useState } from "react";
import { ThemePreferenceControl } from "./theme.js";
import {
  Button,
  Card,
  ChartContainer,
  DataTable,
  Dialog,
  Drawer,
  EmptyState,
  ErrorState,
  FilterBar,
  Metric,
  NoticeState,
  SelectField,
  Skeleton,
  Status,
  Tabs,
  TextInput,
  Tooltip
} from "./primitives.js";

const themeSamples = [
  ["Canvas", "--color-canvas"],
  ["Surface", "--color-surface"],
  ["Text", "--color-text-primary"],
  ["Muted", "--color-text-muted"],
  ["Accent", "--color-accent"],
  ["Positive", "--color-positive"],
  ["Warning", "--color-warning"],
  ["Critical", "--color-critical"]
] as const;

export function DesignSystemShowcase() {
  const overlay = new URLSearchParams(window.location.search).get("overlay");
  const [dialogOpen, setDialogOpen] = useState(overlay === "dialog");
  const [drawerOpen, setDrawerOpen] = useState(overlay === "drawer");

  return (
    <main className="ds-showcase">
      <header className="ds-showcase-header">
        <div>
          <p className="ds-eyebrow">Design system · development only</p>
          <h1>Financial risk interface</h1>
          <p>Illustrative component content for visual and accessibility review. No production records are shown.</p>
        </div>
        <ThemePreferenceControl />
      </header>

      <section className="ds-showcase-section" aria-labelledby="ds-tokens-heading">
        <header><p className="ds-eyebrow">Foundation</p><h2 id="ds-tokens-heading">Semantic color tokens</h2></header>
        <div className="ds-token-grid">
          {themeSamples.map(([label, token]) => (
            <div className="ds-token-sample" key={token}>
              <span className="ds-token-swatch" style={{ backgroundColor: `var(${token})` }} aria-hidden="true" />
              <span>{label}</span>
            </div>
          ))}
        </div>
      </section>

      <section className="ds-showcase-section" aria-labelledby="ds-controls-heading">
        <header><p className="ds-eyebrow">Interaction</p><h2 id="ds-controls-heading">Actions and filters</h2></header>
        <Card title="Button states" eyebrow="Native keyboard behavior">
          <div className="ds-showcase-row">
            <Button variant="primary">Primary action</Button>
            <Button variant="secondary">Secondary action</Button>
            <Button variant="danger">Destructive action</Button>
            <Button variant="secondary" disabled>Unavailable action</Button>
            <Tooltip label="Access is determined by the current server session."><Button type="button">Why unavailable?</Button></Tooltip>
          </div>
        </Card>
        <FilterBar label="Illustrative component filters">
          <TextInput label="Search" placeholder="Reference, owner, or description" />
          <SelectField label="Risk level" defaultValue="all">
            <option value="all">All levels</option><option value="high">High</option><option value="critical">Critical</option>
          </SelectField>
          <Button variant="primary" type="button">Apply filters</Button>
        </FilterBar>
      </section>

      <section className="ds-showcase-section" aria-labelledby="ds-data-heading">
        <header><p className="ds-eyebrow">Information</p><h2 id="ds-data-heading">Metrics, statuses and tables</h2></header>
        <div className="ds-metric-grid">
          <Metric label="Sample records" value="—" detail="No live metric attached" />
          <Metric label="Updated" value="Not configured" detail="Source state remains explicit" />
          <Metric label="Data quality" value={<Status tone="diagnostic">Diagnostic</Status>} detail="Not a production finding" />
        </div>
        <div className="ds-status-grid" aria-label="Status examples">
          <Status tone="neutral">Not configured</Status>
          <Status tone="positive">Verified</Status>
          <Status tone="warning">Review required</Status>
          <Status tone="danger">Unavailable</Status>
          <Status tone="critical">Critical</Status>
          <Status tone="diagnostic">Diagnostic only</Status>
          <Status tone="shadow">Shadow mode</Status>
        </div>
        <Card title="Readable data table" eyebrow="Long labels remain available">
          <DataTable label="Illustrative component table">
            <thead><tr><th scope="col">State</th><th scope="col">Reference</th><th scope="col">Description</th></tr></thead>
            <tbody><tr><td><Status tone="warning">Review required</Status></td><td>Example reference</td><td><span className="ds-table-long-cell" title="A long descriptive label remains available in full">A long descriptive label remains available in full</span></td></tr></tbody>
          </DataTable>
        </Card>
      </section>

      <section className="ds-showcase-section" aria-labelledby="ds-states-heading">
        <header><p className="ds-eyebrow">Resilience</p><h2 id="ds-states-heading">Loading, empty and error states</h2></header>
        <div className="ds-state-grid">
          <Card title="Loading"><Skeleton label="Loading illustrative records" /></Card>
          <Card title="Empty"><EmptyState title="No matching records">Adjust filters or return when new evidence is available.</EmptyState></Card>
          <Card title="Unavailable"><ErrorState title="Source unavailable">The service did not return a usable response. Retry when it is available.</ErrorState></Card>
        </div>
        <div className="ds-notice-grid">
          <NoticeState kind="stale" title="Showing the last validated result">Refresh to check for newer evidence.</NoticeState>
          <NoticeState kind="partial" title="Some sources did not respond">Available sections remain visible with their source state.</NoticeState>
          <NoticeState kind="unauthorized" title="Access is not permitted">Sign in with an authorized session to view this evidence.</NoticeState>
          <NoticeState kind="not-configured" title="This source is not configured">No data request was made for this capability.</NoticeState>
        </div>
        <ChartContainer label="Chart container example" description="No live series is connected in this development preview.">
          <div className="ds-chart-placeholder" aria-hidden="true"><span /><span /><span /><span /><span /></div>
        </ChartContainer>
      </section>

      <section className="ds-showcase-section" aria-labelledby="ds-tabs-heading">
        <header><p className="ds-eyebrow">Navigation</p><h2 id="ds-tabs-heading">Tabs and overlays</h2></header>
        <Card title="Keyboard-operable tabs">
          <Tabs label="Example detail sections" items={[
            { id: "summary", label: "Summary", content: <p>Use arrow keys, Home, or End to move between tabs.</p> },
            { id: "evidence", label: "Evidence", content: <p>Tab content is associated with its selected tab.</p> },
            { id: "history", label: "History", content: <p>Selection does not perform a regulated mutation.</p> }
          ]} />
        </Card>
        <div className="ds-showcase-row">
          <Button variant="primary" onClick={() => setDialogOpen(true)}>Open dialog</Button>
          <Button onClick={() => setDrawerOpen(true)}>Open drawer</Button>
        </div>
        <Dialog open={dialogOpen} title="Review information" description="This preview does not submit or change business data." onClose={() => setDialogOpen(false)}>
          <p>Focus moves into the dialog, remains contained, and returns to the opener when closed.</p>
          <Button variant="primary" onClick={() => setDialogOpen(false)}>Done</Button>
        </Dialog>
        <Drawer open={drawerOpen} title="Context panel" description="A portal inherits the active document theme." onClose={() => setDrawerOpen(false)}>
          <p>Escape closes the panel. Keyboard focus remains within the open panel.</p>
        </Drawer>
      </section>
    </main>
  );
}
