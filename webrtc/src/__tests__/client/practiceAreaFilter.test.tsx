import { fireEvent, render, screen } from "@testing-library/react";
import { FilterBar } from "../../components/Client/Home";

/** MUI's useMediaQuery reads matchMedia; jsdom has none, so the breakpoint is forced here. */
function setViewport(isPhone: boolean) {
  window.matchMedia = jest.fn().mockImplementation((query: string) => ({
    matches: isPhone,
    media: query,
    addEventListener: jest.fn(),
    removeEventListener: jest.fn(),
    addListener: jest.fn(),
    removeListener: jest.fn(),
    dispatchEvent: jest.fn(),
  }));
}

describe("practice-area filter", () => {
  it("is a single select on a phone, not a row of chips", () => {
    // Eight chips wrapped into three or four ragged rows and pushed the attorney list
    // off-screen, which is the layout this replaces.
    setViewport(true);
    render(<FilterBar selectedArea="all" onAreaChange={jest.fn()} />);

    expect(screen.getByRole("combobox", { name: /practice area/i })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Criminal Defense" })).not.toBeInTheDocument();
  });

  it("shows the current choice without opening the menu", () => {
    setViewport(true);
    render(<FilterBar selectedArea="criminal" onAreaChange={jest.fn()} />);
    expect(screen.getByText("Criminal Defense")).toBeInTheDocument();
  });

  it("reports the slug, not the label, when a phone user picks one", () => {
    // The slug is what `?specialization=` is derived from downstream.
    setViewport(true);
    const onAreaChange = jest.fn();
    render(<FilterBar selectedArea="all" onAreaChange={onAreaChange} />);

    fireEvent.mouseDown(screen.getByRole("combobox", { name: /practice area/i }));
    fireEvent.click(screen.getByRole("option", { name: "Family & Estate" }));

    expect(onAreaChange).toHaveBeenCalledWith("family");
  });

  it("keeps every option reachable on a phone", () => {
    setViewport(true);
    render(<FilterBar selectedArea="all" onAreaChange={jest.fn()} />);
    fireEvent.mouseDown(screen.getByRole("combobox", { name: /practice area/i }));
    expect(screen.getAllByRole("option")).toHaveLength(8);
  });

  it("stays as chips above the phone breakpoint", () => {
    setViewport(false);
    const onAreaChange = jest.fn();
    render(<FilterBar selectedArea="all" onAreaChange={onAreaChange} />);

    expect(screen.queryByRole("combobox")).not.toBeInTheDocument();
    expect(screen.getAllByRole("button")).toHaveLength(8);

    fireEvent.click(screen.getByRole("button", { name: "Litigation" }));
    expect(onAreaChange).toHaveBeenCalledWith("litigation");
  });
});
