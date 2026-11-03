import { render, screen, fireEvent, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { ThemeProvider } from "@mui/material/styles";
import { lightTheme } from "../../theme";
import AboutPage from "../../components/About/AboutPage";
import { EMPTY_BRANDING, useBrandingState } from "../../components/States/BrandingState";

const mockProjectLicense: { value: { title: string; text: string } | null } = { value: null };
jest.mock("virtual:oss-notices", () => ({
  ...jest.requireActual("../../test/ossNoticesMock"),
  get projectLicense() {
    return mockProjectLicense.value;
  },
}));

const renderPage = () =>
  render(
    <ThemeProvider theme={lightTheme}>
      <MemoryRouter>
        <AboutPage />
      </MemoryRouter>
    </ThemeProvider>,
  );

describe("About page", () => {
  // The footer's status dot asks the backend; the page must render without one.
  beforeEach(() => {
    global.fetch = jest.fn().mockRejectedValue(new Error("down")) as unknown as typeof fetch;
  });
  afterEach(() => {
    useBrandingState.setState({ branding: EMPTY_BRANDING });
    mockProjectLicense.value = null;
  });

  it("shows the product name, welcome line and the all-rights-reserved line when no LICENSE exists", () => {
    useBrandingState.setState({
      branding: { ...EMPTY_BRANDING, welcome_line: "Welcome to main-dev Law." },
    });
    renderPage();
    expect(screen.getAllByText("MoreInLaw").length).toBeGreaterThan(0);
    expect(screen.getByText("Welcome to main-dev Law.")).toBeInTheDocument();
    expect(screen.getByText("This site runs MoreInLaw software.")).toBeInTheDocument();
    expect(
      screen.getByText("MoreInLaw's own code: all rights reserved. A licence has not been granted yet."),
    ).toBeInTheDocument();
  });

  it("lists notices, filters them and reveals text only when expanded", () => {
    renderPage();
    expect(screen.getByText("3 packages")).toBeInTheDocument();
    expect(screen.queryByText("MIT licence text for alpha")).toBeNull();

    fireEvent.click(screen.getAllByRole("button", { name: /show licence text/i })[0]);
    expect(screen.getByText("MIT licence text for alpha")).toBeInTheDocument();

    fireEvent.change(screen.getByLabelText(/filter/i), { target: { value: "apache" } });
    expect(screen.getByText("1 of 3 packages")).toBeInTheDocument();
    expect(screen.getByText("beta-lib")).toBeInTheDocument();
    expect(screen.queryByText("alpha-lib")).toBeNull();

    fireEvent.change(screen.getByLabelText(/filter/i), { target: { value: "gamma" } });
    expect(screen.getByText("No licence file shipped with this package.")).toBeInTheDocument();
  });

  it("shows the released-under line when a LICENSE exists", () => {
    mockProjectLicense.value = { title: "MIT License", text: "Permission is hereby granted" };
    renderPage();
    expect(screen.getByText("MoreInLaw's own code is released under the MIT License.")).toBeInTheDocument();
    // The site footer's "© All rights reserved" covers the site's content, not the code.
    const licence = screen.getByRole("region", { name: "Software licence" });
    expect(within(licence).queryByText(/all rights reserved/i)).toBeNull();
  });
});
