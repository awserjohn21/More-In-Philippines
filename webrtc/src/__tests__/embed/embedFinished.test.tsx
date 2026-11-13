import { render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";

import { Finished } from "../../components/Routes/EmbedFinished";

const show = (state: unknown) =>
  render(
    <MemoryRouter initialEntries={[{ pathname: "/app/booking-done", state }]}>
      <Finished onDone={() => {}} />
    </MemoryRouter>,
  );

describe("Finished (the done screen in the phone app)", () => {
  it("lists the rows it is given as label and value pairs", () => {
    show({
      title: "You're booked",
      rows: [
        { label: "With", value: "William Regal" },
        { label: "Paid", value: "1,000 sats · Lightning" },
      ],
    });
    for (const [label, value] of [["With", "William Regal"], ["Paid", "1,000 sats · Lightning"]]) {
      const term = screen.getByText(label);
      expect(term.tagName).toBe("DT");
      expect(term.nextElementSibling).toHaveTextContent(value);
      expect(term.nextElementSibling?.tagName).toBe("DD");
    }
  });

  it("shows no list when there are no rows", () => {
    show({ title: "All done", message: "Sent." });
    expect(document.querySelector("dl")).toBeNull();
    expect(screen.getByText("Sent.")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Done" })).toBeInTheDocument();
  });
});
