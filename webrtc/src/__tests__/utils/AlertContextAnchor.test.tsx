import { act, render, screen } from "@testing-library/react";

import { AlertProvider, setAlertAnchor, showAlert } from "../../components/Utils/AlertContext";

// During a call the bottom of the screen holds the call buttons, so the call moves the
// "Dev3 joined the session" style messages to the top while it is on screen.

const toastRoot = () => screen.getByText("Dev3 joined the session").closest(".MuiSnackbar-root");

afterEach(() => act(() => setAlertAnchor("bottom")));

describe("alert placement", () => {
  it("shows messages at the bottom by default", () => {
    render(<AlertProvider><div /></AlertProvider>);
    act(() => showAlert("Dev3 joined the session"));
    expect(toastRoot()).toHaveClass("MuiSnackbar-anchorOriginBottomCenter");
  });

  it("moves messages to the top while a call asks for it, and back after", () => {
    render(<AlertProvider><div /></AlertProvider>);
    act(() => setAlertAnchor("top"));
    act(() => showAlert("Dev3 joined the session"));
    expect(toastRoot()).toHaveClass("MuiSnackbar-anchorOriginTopCenter");
    act(() => setAlertAnchor("bottom"));
    expect(toastRoot()).toHaveClass("MuiSnackbar-anchorOriginBottomCenter");
  });
});
