/** The privacy notice names the operator from the Host's Branding, never a raw placeholder. */

import { render, screen, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { ThemeProvider } from "@mui/material/styles";
import { lightTheme } from "../../theme";
import PrivacyNotice from "../../components/Legal/PrivacyNotice";
import { EMPTY_BRANDING, useBrandingState } from "../../components/States/BrandingState";

beforeEach(() => {
  global.fetch = jest.fn().mockRejectedValue(new Error("down")) as unknown as typeof fetch;
});
afterEach(() => useBrandingState.setState({ branding: EMPTY_BRANDING }));

const renderPage = () =>
  render(
    <ThemeProvider theme={lightTheme}>
      <MemoryRouter initialEntries={["/privacy"]}>
        <PrivacyNotice />
      </MemoryRouter>
    </ThemeProvider>,
  );

describe("Privacy notice operator", () => {
  it("says the details are not published yet, without a PLACEHOLDER", () => {
    renderPage();
    expect(screen.getByRole("heading", { level: 1, name: "Privacy Notice" })).toBeInTheDocument();
    expect(screen.getByText(/have not been published here yet/)).toBeInTheDocument();
    expect(screen.queryByText(/PLACEHOLDER/)).toBeNull();
    expect(screen.getByRole("button", { name: "Back" })).toBeInTheDocument();
  });

  it("shows the Host's registered name, address and privacy contact", () => {
    useBrandingState.setState({
      branding: {
        ...EMPTY_BRANDING,
        product_name: "Acme Legal",
        privacy_org_name: "Acme Legal Services Inc.",
        privacy_org_address: "1 Main St\nManila",
        privacy_contact_name: "Data Protection Officer",
        privacy_contact_email: "dpo@acme.example",
      },
    });
    renderPage();
    const box = screen.getByTestId("privacy-operator");
    expect(within(box).getByText("Acme Legal Services Inc.")).toBeInTheDocument();
    expect(within(box).getByText(/1 Main St/)).toBeInTheDocument();
    expect(within(box).getByText(/Data Protection Officer/)).toBeInTheDocument();
    expect(within(box).getByRole("link", { name: "dpo@acme.example" })).toHaveAttribute("href", "mailto:dpo@acme.example");
    expect(screen.queryByText(/have not been published here yet/)).toBeNull();
  });
});
