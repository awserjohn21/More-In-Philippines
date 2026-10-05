import { fireEvent, render, screen } from "@testing-library/react";
import { FilterBar } from "../../components/Client/Home";
import { PRACTICE_AREAS_FIXTURE } from "../../test/practiceAreasFixture";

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
    render(<FilterBar areas={PRACTICE_AREAS_FIXTURE} selectedArea="all" onAreaChange={jest.fn()} />);

    expect(screen.getByRole("combobox", { name: /practice area/i })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Criminal Defense" })).not.toBeInTheDocument();
  });

  it("shows the current choice without opening the menu", () => {
    setViewport(true);
    render(<FilterBar areas={PRACTICE_AREAS_FIXTURE} selectedArea="Criminal Defense" onAreaChange={jest.fn()} />);
    expect(screen.getByText("Criminal Defense")).toBeInTheDocument();
  });

  it("reports the area name when a phone user picks one", () => {
    // The name is the DB value and exactly what `?specialization=` carries downstream.
    setViewport(true);
    const onAreaChange = jest.fn();
    render(<FilterBar areas={PRACTICE_AREAS_FIXTURE} selectedArea="all" onAreaChange={onAreaChange} />);

    fireEvent.mouseDown(screen.getByRole("combobox", { name: /practice area/i }));
    fireEvent.click(screen.getByRole("option", { name: "Family & Estate" }));

    expect(onAreaChange).toHaveBeenCalledWith("Family & Estate");
  });

  it("keeps every option reachable on a phone", () => {
    setViewport(true);
    render(<FilterBar areas={PRACTICE_AREAS_FIXTURE} selectedArea="all" onAreaChange={jest.fn()} />);
    fireEvent.mouseDown(screen.getByRole("combobox", { name: /practice area/i }));
    // "All Attorneys" plus every area in the vocabulary -- Bankruptcy included, which the
    // old hardcoded chip list never offered even though the DB and lawyer search did.
    expect(screen.getAllByRole("option")).toHaveLength(PRACTICE_AREAS_FIXTURE.length + 1);
    expect(screen.getByRole("option", { name: "Bankruptcy" })).toBeInTheDocument();
  });

  it("offers exactly the areas it is given, so a newly added area needs no code change", () => {
    setViewport(false);
    render(<FilterBar areas={["Maritime Law"]} selectedArea="all" onAreaChange={jest.fn()} />);

    expect(screen.getByRole("button", { name: "Maritime Law" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Litigation" })).not.toBeInTheDocument();
    expect(screen.getAllByRole("button")).toHaveLength(2);
  });

  it("stays as chips above the phone breakpoint", () => {
    setViewport(false);
    const onAreaChange = jest.fn();
    render(<FilterBar areas={PRACTICE_AREAS_FIXTURE} selectedArea="all" onAreaChange={onAreaChange} />);

    expect(screen.queryByRole("combobox")).not.toBeInTheDocument();
    expect(screen.getAllByRole("button")).toHaveLength(PRACTICE_AREAS_FIXTURE.length + 1);

    fireEvent.click(screen.getByRole("button", { name: "Litigation" }));
    expect(onAreaChange).toHaveBeenCalledWith("Litigation");
  });
});
