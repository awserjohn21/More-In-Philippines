import { act, render, screen } from "@testing-library/react";
import { ThemeProvider } from "@mui/material";
import { MemoryRouter, Route, Routes } from "react-router-dom";

import { AlertProvider, showConfirm } from "../../components/Utils/AlertContext";
import { useAlertTheme } from "../../components/States/AlertThemeState";
import AuthenticatedThemeProvider from "../../components/Routes/AuthenticatedThemeProvider";
import { useBrandingState } from "../../components/States/BrandingState";
import { useThemeState } from "../../components/States/ThemeState";
import { darkTheme, lightTheme } from "../../theme";

// Confirm dialogs and toasts, the logout warning among them, follow the signed-in page's light or
// dark mode. They are drawn above the app's always-light root theme, so the page has to hand its
// theme over.

beforeEach(() => {
  // The real `load` fetches the Host's branding over the network.
  useBrandingState.setState({ load: jest.fn().mockResolvedValue(undefined) });
});

afterEach(() => {
  useAlertTheme.getState().setTheme(null);
  useThemeState.setState({ mode: "light" });
});

const renderSignedInLayout = () =>
  render(
    <MemoryRouter>
      <Routes>
        <Route element={<AuthenticatedThemeProvider />}>
          <Route path="/" element={<div>page</div>} />
        </Route>
      </Routes>
    </MemoryRouter>,
  );

describe("the signed-in layout hands its theme to the alerts", () => {
  it("publishes the dark theme in dark mode and clears it when the layout goes", () => {
    useThemeState.setState({ mode: "dark" });
    const { unmount } = renderSignedInLayout();
    expect(useAlertTheme.getState().theme?.palette.mode).toBe("dark");
    unmount();
    expect(useAlertTheme.getState().theme).toBeNull();
  });

  it("publishes the light theme in light mode", () => {
    renderSignedInLayout();
    expect(useAlertTheme.getState().theme?.palette.mode).toBe("light");
  });
});

describe("the confirm dialog", () => {
  const openConfirm = async () => {
    render(
      <ThemeProvider theme={lightTheme}>
        <AlertProvider>
          <div />
        </AlertProvider>
      </ThemeProvider>,
    );
    act(() => {
      void showConfirm("Log out?", "Logging out removes your chat history from this device.", "Log out", "Cancel");
    });
    return screen.findByRole("dialog");
  };

  it("is dark while a dark page is showing", async () => {
    act(() => useAlertTheme.getState().setTheme(darkTheme));
    expect(await openConfirm()).toHaveStyle({ backgroundColor: darkTheme.palette.background.paper });
  });

  it("stays light where no signed-in page is showing", async () => {
    expect(await openConfirm()).toHaveStyle({ backgroundColor: lightTheme.palette.background.paper });
  });
});
