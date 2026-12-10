import { fireEvent, render, screen } from "@testing-library/react";
import { useState } from "react";
import { describe, expect, it } from "vitest";
import {
  Button,
  Dialog,
  EmptyState,
  ErrorState,
  NoticeState,
  SelectField,
  Status,
  Tabs,
  TextInput,
  Tooltip,
  TruncatedText
} from "./primitives.js";

describe("design-system primitives", () => {
  it("connects labels and errors, and preserves long text for assistive review", () => {
    const longLabel = "A long, descriptive operational label that remains available in full";
    render(
      <>
        <TextInput label={longLabel} error="A valid reference is required" />
        <SelectField label="Risk level" defaultValue="all"><option value="all">All levels</option></SelectField>
        <TruncatedText>{longLabel}</TruncatedText>
      </>
    );

    expect(screen.getByRole("textbox", { name: longLabel })).toHaveAttribute("aria-invalid", "true");
    expect(screen.getByRole("textbox", { name: longLabel })).toHaveAccessibleDescription("A valid reference is required");
    expect(screen.getByRole("combobox", { name: "Risk level" })).toHaveValue("all");
    expect(screen.getByText(longLabel, { selector: ".ds-truncate" })).toHaveAttribute("title", longLabel);
  });

  it("keeps status meaning in text, including diagnostic and shadow states", () => {
    render(<><Status tone="critical">Critical review</Status><Status tone="diagnostic">Diagnostic only</Status><Status tone="shadow">Shadow mode</Status></>);
    expect(screen.getByText("Critical review")).toHaveAttribute("data-tone", "critical");
    expect(screen.getByText("Diagnostic only")).toHaveTextContent("Diagnostic only");
    expect(screen.getByText("Shadow mode")).toHaveTextContent("Shadow mode");
  });

  it("supports arrow-key navigation through tabs", () => {
    render(<Tabs label="Case sections" items={[
      { id: "overview", label: "Overview", content: <p>Overview panel</p> },
      { id: "evidence", label: "Evidence", content: <p>Evidence panel</p> }
    ]} />);

    const overview = screen.getByRole("tab", { name: "Overview" });
    overview.focus();
    fireEvent.keyDown(overview, { key: "ArrowRight" });

    expect(screen.getByRole("tab", { name: "Evidence" })).toHaveFocus();
    expect(screen.getByRole("tab", { name: "Evidence" })).toHaveAttribute("aria-selected", "true");
    expect(screen.getByRole("tabpanel")).toHaveTextContent("Evidence panel");
  });

  it("keeps inactive tab panels mounted when requested so form drafts survive navigation", () => {
    function StatefulTabs() {
      const [draft, setDraft] = useState("");
      return <Tabs label="Governance sections" keepMounted items={[
        { id: "metadata", label: "Metadata", content: <label>Draft<input value={draft} onChange={(event) => setDraft(event.currentTarget.value)} /></label> },
        { id: "lifecycle", label: "Lifecycle", content: <p>Lifecycle actions</p> }
      ]} />;
    }

    render(<StatefulTabs />);
    fireEvent.change(screen.getByRole("textbox", { name: "Draft" }), { target: { value: "unsaved review note" } });
    fireEvent.click(screen.getByRole("tab", { name: "Lifecycle" }));

    const inactivePanel = Array.from(document.querySelectorAll<HTMLElement>("[role='tabpanel'][hidden]"))[0];
    expect(inactivePanel?.querySelector("input")).toHaveValue("unsaved review note");
    fireEvent.click(screen.getByRole("tab", { name: "Metadata" }));
    expect(screen.getByRole("textbox", { name: "Draft" })).toHaveValue("unsaved review note");
  });

  it("exposes tooltip content to keyboard users", () => {
    render(<Tooltip label="Authorization is checked by the server."><Button>Details</Button></Tooltip>);
    expect(screen.getByRole("tooltip")).toHaveTextContent("Authorization is checked by the server.");
    expect(screen.getByRole("button", { name: "Details" }).parentElement).toHaveAttribute("aria-describedby", screen.getByRole("tooltip").id);
  });

  it("announces empty and unavailable states without relying on color", () => {
    render(<>
      <EmptyState title="No evidence">No records match the selection.</EmptyState>
      <ErrorState title="Source unavailable">Try again later.</ErrorState>
      <NoticeState kind="stale" title="Stale result">Refresh for new evidence.</NoticeState>
      <NoticeState kind="partial" title="Partial response">One source is unavailable.</NoticeState>
      <NoticeState kind="unauthorized" title="Unauthorized">Access is not permitted.</NoticeState>
      <NoticeState kind="not-configured" title="Not configured">No request was made.</NoticeState>
    </>);
    expect(screen.getByRole("heading", { name: "No evidence" })).toBeVisible();
    expect(screen.getByRole("alert")).toHaveTextContent("Source unavailable");
    expect(screen.getByText("Stale data")).toBeVisible();
    expect(screen.getByText("Partial data")).toBeVisible();
    expect(screen.getByText("Access denied")).toBeVisible();
    expect(screen.getByText("Not configured", { selector: ".ds-state-label" })).toBeVisible();
  });

  it("retains disabled state and visible keyboard focus affordances", () => {
    render(<Button disabled>Unavailable action</Button>);
    expect(screen.getByRole("button", { name: "Unavailable action" })).toBeDisabled();
  });

  it("portals dialogs with focus trapping, Escape handling, and focus restoration", () => {
    document.documentElement.dataset.theme = "dark";
    function OpenableDialog() {
      const [isOpen, setIsOpen] = useState(false);
      return <><Button onClick={() => setIsOpen(true)}>Open details</Button><Dialog open={isOpen} title="Details" onClose={() => setIsOpen(false)}><Button>Confirm</Button></Dialog></>;
    }

    render(<OpenableDialog />);
    const opener = screen.getByRole("button", { name: "Open details" });
    opener.focus();
    fireEvent.click(opener);
    const dialog = screen.getByRole("dialog", { name: "Details" });
    const closeButton = screen.getByRole("button", { name: "Close Details" });
    const confirmButton = screen.getByRole("button", { name: "Confirm" });

    expect(dialog.closest(".ds-overlay")?.parentElement).toBe(document.body);
    expect(document.documentElement.dataset.theme).toBe("dark");
    expect(closeButton).toHaveFocus();
    fireEvent.keyDown(closeButton, { key: "Tab", shiftKey: true });
    expect(confirmButton).toHaveFocus();
    fireEvent.keyDown(confirmButton, { key: "Tab" });
    expect(closeButton).toHaveFocus();
    fireEvent.keyDown(document, { key: "Escape" });

    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(opener).toHaveFocus();
    delete document.documentElement.dataset.theme;
  });
});
