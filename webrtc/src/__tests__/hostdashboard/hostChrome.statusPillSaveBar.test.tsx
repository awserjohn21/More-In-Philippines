import { fireEvent, render, screen } from "@testing-library/react";
import { SaveBar, StatusPill } from "../../components/SuperAdmin/hostChrome";

describe("StatusPill", () => {
  it("draws each half in order, with its icon where one is given", () => {
    render(
      <StatusPill
        halves={[
          { text: "Pending", tone: "warning", icon: "clock" },
          { text: "3 days", tone: "plain" },
        ]}
      />,
    );
    const pending = screen.getByText("Pending");
    const days = screen.getByText("3 days");
    expect(pending.compareDocumentPosition(days) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(screen.getByTestId("AccessTimeIcon")).toBeInTheDocument();
  });

  it("maps each icon name to its glyph", () => {
    render(
      <>
        <StatusPill halves={[{ text: "Approved", tone: "success", icon: "check" }]} />
        <StatusPill halves={[{ text: "Revoked", tone: "error", icon: "cross" }]} />
        <StatusPill halves={[{ text: "Always", tone: "plain", icon: "shield" }]} />
      </>,
    );
    expect(screen.getByTestId("CheckIcon")).toBeInTheDocument();
    expect(screen.getByTestId("CloseIcon")).toBeInTheDocument();
    expect(screen.getByTestId("ShieldOutlinedIcon")).toBeInTheDocument();
  });

  it("draws no icon for a half without one", () => {
    render(<StatusPill halves={[{ text: "Info", tone: "info" }]} />);
    expect(screen.getByText("Info").querySelector("svg")).toBeNull();
  });
});

describe("SaveBar", () => {
  it("renders nothing while there is nothing to save", () => {
    render(<SaveBar open={false} message="2 unsaved changes" onDiscard={jest.fn()} onSave={jest.fn()} />);
    expect(screen.queryByText("2 unsaved changes")).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Discard" })).not.toBeInTheDocument();
  });

  it("shows the message and hands Discard and Save to the page", () => {
    const onDiscard = jest.fn();
    const onSave = jest.fn();
    render(<SaveBar open message="2 unsaved changes" saveLabel="Save for everyone" onDiscard={onDiscard} onSave={onSave} />);

    expect(screen.getByText("2 unsaved changes")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Discard" }));
    fireEvent.click(screen.getByRole("button", { name: "Save for everyone" }));
    expect(onDiscard).toHaveBeenCalledTimes(1);
    expect(onSave).toHaveBeenCalledTimes(1);
  });

  it("says it is saving and blocks a second save meanwhile", () => {
    const onSave = jest.fn();
    render(<SaveBar open saving message="1 unsaved change" onDiscard={jest.fn()} onSave={onSave} />);

    const save = screen.getByRole("button", { name: "Saving…" });
    expect(save).toBeDisabled();
    expect(screen.getByRole("button", { name: "Discard" })).toBeDisabled();
  });
});
