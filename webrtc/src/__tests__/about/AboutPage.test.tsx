import { render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { ThemeProvider } from "@mui/material/styles";
import { lightTheme } from "../../theme";
import { ANDROID_ROBOT_CC_NOTICE, ANDROID_TRADEMARK_NOTICE } from "../../config/androidApp";
import AboutPage from "../../components/About/AboutPage";
import { EMPTY_BRANDING, useBrandingState } from "../../components/States/BrandingState";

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
  });

  it("shows the product name and the Host's welcome line", () => {
    useBrandingState.setState({
      branding: { ...EMPTY_BRANDING, welcome_line: "Welcome to main-dev Law." },
    });
    renderPage();
    expect(screen.getAllByText("MoreInLaw").length).toBeGreaterThan(0);
    expect(screen.getByText("Welcome to main-dev Law.")).toBeInTheDocument();
    expect(screen.getByText("This site runs MoreInLaw software.")).toBeInTheDocument();
  });

  it("describes the site and who it is for", () => {
    renderPage();
    expect(screen.getByText(/connects people who need legal help with verified lawyers/i)).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Who it's for" })).toBeInTheDocument();
    expect(screen.getByText("People who need legal help")).toBeInTheDocument();
    expect(screen.getByText("Lawyers")).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "What you can do here" })).toBeInTheDocument();
    expect(screen.getByText("Verified lawyers")).toBeInTheDocument();
  });

  it("shows no licence list or licence section", () => {
    renderPage();
    expect(screen.queryByText(/open-source notices/i)).toBeNull();
    expect(screen.queryByText(/software licence/i)).toBeNull();
    expect(screen.queryByLabelText(/filter/i)).toBeNull();
  });

  it("the get-started buttons go to the lawyer list and to lawyer sign-up", () => {
    renderPage();
    expect(screen.getByRole("link", { name: "Find a lawyer" })).toHaveAttribute("href", "/");
    expect(screen.getByRole("link", { name: "Join as a lawyer" })).toHaveAttribute("href", "/admin/signup");
    expect(screen.getByRole("link", { name: /request pro bono/i })).toHaveAttribute("href", "/signup");
  });

  it("shows a get-in-touch email only when the Host set one", () => {
    const { unmount } = renderPage();
    expect(screen.queryByRole("heading", { name: "Get in touch" })).toBeNull();
    unmount();

    useBrandingState.setState({ branding: { ...EMPTY_BRANDING, privacy_contact_email: "hello@example.org" } });
    renderPage();
    expect(screen.getByRole("heading", { name: "Get in touch" })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "hello@example.org" })).toHaveAttribute("href", "mailto:hello@example.org");
  });

  it("has a Trademarks section with Google's Android notices and the licence link", () => {
    renderPage();
    expect(screen.getByRole("heading", { name: "Trademarks" })).toBeInTheDocument();
    expect(screen.getByText(ANDROID_TRADEMARK_NOTICE)).toBeInTheDocument();
    // The licence name is a link inside the sentence, so match the paragraph by its whole text.
    expect(screen.getByText((_, el) => el?.tagName === "P" && el.textContent === ANDROID_ROBOT_CC_NOTICE)).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Creative Commons 3.0 Attribution License" })).toHaveAttribute(
      "href",
      "https://creativecommons.org/licenses/by/3.0/",
    );
  });
});
