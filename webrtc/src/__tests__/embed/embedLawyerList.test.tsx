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
});
