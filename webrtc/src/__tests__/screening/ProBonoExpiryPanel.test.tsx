// Tests for the pro-bono expiry panel behind the top-bar chip. If these fail, a lawyer would
// report a wrong download count, a missing or wrong removal date, or the footer going nowhere.
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import ProBonoExpiryPanel from "../../components/Screening/ProBonoExpiryPanel";
import { ExpiryBatch } from "../../components/Screening/queueRows";

const batch = (over: Partial<ExpiryBatch>): ExpiryBatch => ({
  removalDate: new Date("2026-11-16T00:00:00Z"),
  total: 3,
  left: 2,
  daysLeft: 6,
  ...over,
});

describe("ProBonoExpiryPanel", () => {
  it("states the retention rule, progress, and column labels", () => {
    render(
      <ProBonoExpiryPanel
        batches={[batch({})]}
        totalForms={11}
        totalLeft={10}
        retentionDays={7}
        onDownload={jest.fn()}
      />,
    );
    expect(screen.getByText("Each approved form is deleted 7 days after you approve it.")).toBeInTheDocument();
    expect(screen.getByText("1 of 11 downloaded")).toBeInTheDocument();
    expect(screen.getByText("DELETED ON")).toBeInTheDocument();
    expect(screen.getByText("FORMS LEFT")).toBeInTheDocument();
  });

  it("shows one row per batch with its date, count and countdown badge", () => {
    render(
      <ProBonoExpiryPanel
        batches={[
          batch({ removalDate: new Date("2026-11-16T00:00:00Z"), left: 2, daysLeft: 6 }),
          batch({ removalDate: new Date("2026-11-18T00:00:00Z"), left: 5, total: 5, daysLeft: 8 }),
        ]}
        totalForms={10}
        totalLeft={7}
        retentionDays={7}
        onDownload={jest.fn()}
      />,
    );
    expect(screen.getByText("Mon, Nov 16")).toBeInTheDocument();
    expect(screen.getByText("Wed, Nov 18")).toBeInTheDocument();
    expect(screen.getByText("2")).toBeInTheDocument();
    expect(screen.getByText("5")).toBeInTheDocument();
    expect(screen.getByText("6 days")).toBeInTheDocument();
    expect(screen.getByText("8 days")).toBeInTheDocument();
  });

  it("marks a fully-saved batch as Saved instead of a countdown", () => {
    render(
      <ProBonoExpiryPanel
        batches={[batch({ left: 0, total: 3, daysLeft: 6 })]}
        totalForms={3}
        totalLeft={0}
        retentionDays={7}
        onDownload={jest.fn()}
      />,
    );
    expect(screen.getByText("Saved")).toBeInTheDocument();
    expect(screen.queryByText("6 days")).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: /all forms downloaded/i })).toBeInTheDocument();
  });

  it("the footer button downloads the remaining forms", async () => {
    const onDownload = jest.fn();
    const user = userEvent.setup();
    render(
      <ProBonoExpiryPanel
        batches={[batch({})]}
        totalForms={11}
        totalLeft={10}
        retentionDays={7}
        onDownload={onDownload}
      />,
    );
    await user.click(screen.getByRole("button", { name: /download from approved list/i }));
    expect(onDownload).toHaveBeenCalledTimes(1);
  });
});
