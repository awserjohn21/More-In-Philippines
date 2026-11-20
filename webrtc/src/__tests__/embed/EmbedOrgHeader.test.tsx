import { act, render as rtlRender, screen } from "@testing-library/react";
import { ThemeProvider } from "@mui/material/styles";
import type { ReactElement } from "react";
import { embedTheme } from "../../theme";
import EmbedOrgHeader from "../../components/Routes/EmbedOrgHeader";
import { EMPTY_BRANDING, useBrandingState } from "../../components/States/BrandingState";
import { captureOrgHeaderChoice } from "../../components/Routes/embedChrome";
import api from "../../components/Utils/apiClient";

jest.mock("../../components/Utils/apiClient", () => ({ __esModule: true, default: { get: jest.fn() } }));
const get = api.get as jest.Mock;
const render = (ui: ReactElement) => rtlRender(<ThemeProvider theme={embedTheme}>{ui}</ThemeProvider>);

function setStore(orgName: string | null, branding: Partial<typeof EMPTY_BRANDING> = {}) {
  act(() => useBrandingState.setState({ orgName, branding: { ...EMPTY_BRANDING, ...branding }, loaded: true }));
}

afterEach(() => {
  get.mockReset();
  act(() => useBrandingState.setState({ orgName: null, branding: EMPTY_BRANDING, loaded: false }));
});

describe("organization header", () => {
  it("leaves the bar to the app when it asks", () => {
    setStore("MoreInPhilippines");
    captureOrgHeaderChoice("?then=%2Fapp%2Fconsultations&org_header=app");
    const { container } = render(<EmbedOrgHeader />);
    expect(screen.queryByRole("banner")).toBeNull();
    expect(container).toBeEmptyDOMElement();
    captureOrgHeaderChoice("");
    render(<EmbedOrgHeader />);
    expect(screen.getByRole("banner")).toBeInTheDocument();
  });

  it("names the organization by its directory name first", () => {
    setStore("MoreInPhilippines", { product_name: "main-dev Legal" });
    render(<EmbedOrgHeader />);
    expect(screen.getByRole("banner")).toHaveTextContent("MoreInPhilippines");
  });

  it("falls back to the branding name, then to MoreInLaw", () => {
    setStore(null, { product_name: "main-dev Legal" });
    const { unmount } = render(<EmbedOrgHeader />);
    expect(screen.getByRole("banner")).toHaveTextContent("main-dev Legal");
    unmount();
    setStore(null);
    render(<EmbedOrgHeader />);
    expect(screen.getByRole("banner")).toHaveTextContent("MoreInLaw");
  });

  it("shows the uploaded logo when there is one, else the icon", () => {
    setStore("MoreInPhilippines", { logo_data_url: "data:image/png;base64,AAAA" });
    const { container, unmount } = render(<EmbedOrgHeader />);
    expect(container.querySelector("img")).toHaveAttribute("src", "data:image/png;base64,AAAA");
    unmount();
    setStore("MoreInPhilippines", { icon_key: "balance" });
    const second = render(<EmbedOrgHeader />);
    expect(second.container.querySelector("img")).toBeNull();
    expect(second.container.querySelector("svg")).not.toBeNull();
  });
});

describe("loading the organization name", () => {
  it("reads the directory name from the site's identity", async () => {
    get.mockImplementation((url: string) =>
      Promise.resolve({ data: url === "/api/host_identity" ? { slug: "more-in-ph", operator_npub: "npub1x", name: "MoreInPhilippines" } : {} }),
    );
    await act(() => useBrandingState.getState().load());
    expect(useBrandingState.getState().orgName).toBe("MoreInPhilippines");
    expect(useBrandingState.getState().loaded).toBe(true);
  });

  it("keeps the branding when the site has no identity", async () => {
    get.mockImplementation((url: string) =>
      url === "/api/host_identity"
        ? Promise.reject(new Error("503"))
        : Promise.resolve({ data: { product_name: "main-dev Legal" } }),
    );
    await act(() => useBrandingState.getState().load());
    expect(useBrandingState.getState().orgName).toBeNull();
    expect(useBrandingState.getState().branding.product_name).toBe("main-dev Legal");
  });
});
