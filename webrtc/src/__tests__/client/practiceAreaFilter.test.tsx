import { fireEvent, render, screen, within } from "@testing-library/react";
import { LawyerFilterPanel } from "../../components/Client/Home";
import { PRACTICE_AREAS_FIXTURE } from "../../test/practiceAreasFixture";

const renderPanel = (overrides: Partial<React.ComponentProps<typeof LawyerFilterPanel>> = {}) => {
  const props: React.ComponentProps<typeof LawyerFilterPanel> = {
    areas: PRACTICE_AREAS_FIXTURE,
    selectedArea: "all",
    onAreaChange: jest.fn(),
    sort: "nearest",
    onSortChange: jest.fn(),
    locationStatus: "granted",
    ...overrides,
  };
  render(<LawyerFilterPanel {...props} />);
  return props;
};

const areaGroup = () => screen.getByRole("radiogroup", { name: "Practice area" });

describe("lawyer filter panel", () => {
  it("lists every practice area as one choice, plus All Attorneys", () => {
    renderPanel();
    // Bankruptcy included: the old hardcoded chip list never offered it even though the DB did.
    expect(within(areaGroup()).getAllByRole("radio")).toHaveLength(PRACTICE_AREAS_FIXTURE.length + 1);
    expect(within(areaGroup()).getByRole("radio", { name: "Bankruptcy" })).toBeInTheDocument();
  });

  it("offers exactly the areas it is given, so a newly added area needs no code change", () => {
    renderPanel({ areas: ["Maritime Law"] });
    expect(within(areaGroup()).getAllByRole("radio")).toHaveLength(2);
    expect(within(areaGroup()).getByRole("radio", { name: "Maritime Law" })).toBeInTheDocument();
  });

  it("shows the current choice as selected", () => {
    renderPanel({ selectedArea: "Criminal Defense" });
    expect(within(areaGroup()).getByRole("radio", { name: "Criminal Defense" })).toBeChecked();
    expect(within(areaGroup()).getByRole("radio", { name: "All Attorneys" })).not.toBeChecked();
  });

  it("reports the area name when one is picked", () => {
    // The name is the DB value and exactly what `?specialization=` carries downstream.
    const { onAreaChange } = renderPanel();
    fireEvent.click(within(areaGroup()).getByRole("radio", { name: "Family & Estate" }));
    expect(onAreaChange).toHaveBeenCalledWith("Family & Estate");
  });

  it("reports the no-filter value when All Attorneys is picked", () => {
    const { onAreaChange } = renderPanel({ selectedArea: "Litigation" });
    fireEvent.click(within(areaGroup()).getByRole("radio", { name: "All Attorneys" }));
    expect(onAreaChange).toHaveBeenCalledWith("all");
  });

  it("reports a sort change", () => {
    const { onSortChange } = renderPanel();
    fireEvent.click(screen.getByRole("radio", { name: "Default order" }));
    expect(onSortChange).toHaveBeenCalledWith("default");
  });

  it("disables Nearest first and says why when location access was refused", () => {
    renderPanel({ locationStatus: "denied", sort: "default" });
    expect(screen.getByRole("radio", { name: "Nearest first" })).toBeDisabled();
    expect(screen.getByText(/location is off/i)).toBeInTheDocument();
  });

  it("keeps Nearest first available once the location is known", () => {
    renderPanel({ locationStatus: "granted" });
    expect(screen.getByRole("radio", { name: "Nearest first" })).toBeEnabled();
    expect(screen.getByRole("radio", { name: "Nearest first" })).toBeChecked();
  });
});
