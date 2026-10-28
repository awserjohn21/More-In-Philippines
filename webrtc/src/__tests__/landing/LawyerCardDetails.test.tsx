/** The full landing card advertises location, a clamped bio and a visible "Verified lawyer" label. */

import { render, screen } from "@testing-library/react";
import { ThemeProvider } from "@mui/material/styles";
import { lightTheme } from "../../theme";
import { LawyerCard, type Lawyer } from "../../components/Client/Lawyers/LawyerCard";
import { lawyerLocation } from "../../components/Client/Lawyers/lawyerLocation";

const lawyer: Lawyer = {
  id: "1",
  name: "Maria Reyes",
  image: "",
  about: "Family law practitioner.",
  hasBadge: true,
  label: { municipality: "Quezon City", region: "NCR", sub_region: "Metro Manila" },
  specialization: ["Family Law"],
};

const renderCard = (l: Lawyer, compact = false) =>
  render(
    <ThemeProvider theme={lightTheme}>
      <LawyerCard lawyer={l} compact={compact} />
    </ThemeProvider>,
  );

describe("LawyerCard", () => {
  it("shows location, bio and the Verified lawyer label", () => {
    renderCard(lawyer);
    expect(screen.getByText("Quezon City, Metro Manila")).toBeInTheDocument();
    expect(screen.getByText("Family law practitioner.")).toBeInTheDocument();
    expect(screen.getByText("Verified lawyer")).toBeInTheDocument();
    expect(screen.getByRole("img", { name: /Certified by/ })).toBeInTheDocument();
  });

  it("falls back to the address, and omits location and label when unknown", () => {
    expect(lawyerLocation({ address: " 12 Main St " })).toBe("12 Main St");
    renderCard({ ...lawyer, label: undefined, hasBadge: false });
    expect(screen.queryByText("Verified lawyer")).not.toBeInTheDocument();
    expect(screen.queryByText(/Quezon/)).not.toBeInTheDocument();
  });

  it("hides the bio in compact mode", () => {
    renderCard(lawyer, true);
    expect(screen.queryByText("Family law practitioner.")).not.toBeInTheDocument();
  });
});
