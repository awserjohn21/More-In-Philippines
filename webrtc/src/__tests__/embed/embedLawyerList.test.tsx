import { fireEvent, render, screen } from "@testing-library/react";
import EmbedLawyerList from "../../components/Client/Lawyers/EmbedLawyerList";
import type { Lawyer } from "../../components/Client/Lawyers/LawyerCard";

const lawyers: Lawyer[] = [
  { id: "1", name: "Atty. Reyes", image: "", specialization: ["Family Law", "Labor"], address: "Manila" },
  { id: "2", name: "Atty. Santos", image: "", specialization: ["Land & Property"] },
];

function setup(over: Partial<React.ComponentProps<typeof EmbedLawyerList>> = {}) {
  const props = {
    lawyers,
    areas: ["Family Law", "Labor"],
    selectedArea: null,
    onSelectArea: jest.fn(),
    onBook: jest.fn(),
    notice: null,
    onDismissNotice: jest.fn(),
    locationLabel: null,
    onOpenLocation: jest.fn(),
    nearYou: false,
    ...over,
  };
  render(<EmbedLawyerList {...props} />);
  return props;
}

describe("EmbedLawyerList", () => {
  it("shows the count and one card per lawyer", () => {
    setup();
    expect(screen.getByText("2 lawyers available")).toBeInTheDocument();
    expect(screen.getByText("Atty. Reyes")).toBeInTheDocument();
    expect(screen.getByText("Land & Property")).toBeInTheDocument();
  });

  it("puts areas and place on one line under the name, with no separate request row", () => {
    setup();
    expect(screen.getByText("Family Law · Labor · Manila")).toBeInTheDocument();
    expect(screen.queryByText("Request consult")).not.toBeInTheDocument();
  });

  it("search narrows the list and the heading", () => {
    setup();
    fireEvent.change(screen.getByRole("searchbox"), { target: { value: "santos" } });
    expect(screen.queryByText("Atty. Reyes")).not.toBeInTheDocument();
    expect(screen.getByText("1 lawyer available")).toBeInTheDocument();
  });

  it("request consult row books that lawyer", () => {
    const p = setup();
    fireEvent.click(screen.getByRole("button", { name: /Request consult with Atty. Santos/ }));
    expect(p.onBook).toHaveBeenCalledWith(lawyers[1]);
  });

  it("practice-area pill selects, All areas clears", () => {
    const p = setup();
    fireEvent.click(screen.getByRole("button", { name: "Labor" }));
    expect(p.onSelectArea).toHaveBeenCalledWith("Labor");
    fireEvent.click(screen.getByRole("button", { name: "All areas" }));
    expect(p.onSelectArea).toHaveBeenCalledWith(null);
  });

  it("renders a dismissible notice", () => {
    const p = setup({ notice: "You're booked." });
    expect(screen.getByText("You're booked.")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /close/i }));
    expect(p.onDismissNotice).toHaveBeenCalled();
  });

  describe("paging", () => {
    const many: Lawyer[] = Array.from({ length: 25 }, (_, i) => ({
      id: String(i + 1),
      name: `Atty. Lawyer ${String(i + 1).padStart(2, "0")}`,
      image: "",
    }));

    it("shows one page of eight and keeps the full count in the heading", () => {
      setup({ lawyers: many });
      expect(screen.getByText("25 lawyers available")).toBeInTheDocument();
      expect(screen.getByText("Atty. Lawyer 08")).toBeInTheDocument();
      expect(screen.queryByText("Atty. Lawyer 09")).not.toBeInTheDocument();
      expect(screen.getByText("Page 1 of 4")).toBeInTheDocument();
    });

    it("next and previous move between pages", () => {
      setup({ lawyers: many });
      fireEvent.click(screen.getByRole("button", { name: "Next page" }));
      expect(screen.getByText("Atty. Lawyer 09")).toBeInTheDocument();
      expect(screen.queryByText("Atty. Lawyer 08")).not.toBeInTheDocument();
      expect(screen.getByText("Page 2 of 4")).toBeInTheDocument();
      fireEvent.click(screen.getByRole("button", { name: "Previous page" }));
      expect(screen.getByText("Atty. Lawyer 01")).toBeInTheDocument();
    });

    it("searching goes back to page one and hides the pager when one page is enough", () => {
      setup({ lawyers: many });
      fireEvent.click(screen.getByRole("button", { name: "Next page" }));
      fireEvent.change(screen.getByRole("searchbox"), { target: { value: "Lawyer 23" } });
      expect(screen.getByText("Atty. Lawyer 23")).toBeInTheDocument();
      expect(screen.queryByRole("button", { name: "Next page" })).not.toBeInTheDocument();
    });

    it("has no pager for a short list", () => {
      setup();
      expect(screen.queryByText(/^Page /)).not.toBeInTheDocument();
    });
  });

  it("shows city, years in practice and a Pro bono pill like the prototype, and leaves out what a profile lacks", () => {
    const year = new Date().getFullYear();
    setup({
      lawyers: [
        { id: "7", name: "Atty. Villanueva", image: "", label: { municipality: "Quezon City" }, practicingSince: year - 12, hasBadge: true, specialization: ["Family Law"] },
        { id: "8", name: "Atty. Blank", image: "" },
      ],
    });
    expect(screen.getByText("Family Law · Quezon City · 12 yrs practice")).toBeInTheDocument();
    expect(screen.getAllByText("Pro bono")).toHaveLength(1);
    const card = screen.getByRole("button", { name: /Request consult with Atty. Villanueva/ });
    expect(card).toHaveTextContent("Family Law");
  });

  it("tapping anywhere on a card books that lawyer", () => {
    const p = setup();
    fireEvent.click(screen.getByText("Atty. Reyes"));
    expect(p.onBook).toHaveBeenCalledWith(lawyers[0]);
  });

  it("the location pill opens the location sheet and shows the chosen place", () => {
    const p = setup();
    fireEvent.click(screen.getByRole("button", { name: "Location" }));
    expect(p.onOpenLocation).toHaveBeenCalled();
  });

  it("names the chosen place on the pill and marks it on", () => {
    setup({ locationLabel: "Quezon City" });
    expect(screen.getByRole("button", { name: "Quezon City" })).toHaveAttribute("aria-pressed", "true");
  });

  it("says the list is sorted near you once location is known", () => {
    setup({ nearYou: true });
    expect(screen.getByRole("heading", { level: 2, name: /available · near you$/ })).toBeInTheDocument();
    expect(screen.getByRole("heading", { level: 1, name: "Lawyers" })).toBeInTheDocument();
  });
});
