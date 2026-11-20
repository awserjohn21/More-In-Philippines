import type { ComponentProps } from "react";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

import JoinSessionPreview from "../../components/Video/JoinSessionPreview";

// The preview before a video consultation: the camera with its mic, camera and settings controls on
// top, device menus on the mic and camera buttons, the session limit under it, and one footer row
// with "Always show this preview" and "Start consultation".

const mockNavigate = jest.fn();
jest.mock("react-router-dom", () => ({
  ...jest.requireActual("react-router-dom"),
  useNavigate: () => mockNavigate,
}));

// The real dialog pulls in @sapphi-red/web-noise-suppressor, which needs AudioWorkletNode (not in jsdom).
const mockDeviceSettings = jest.fn();
jest.mock("../../components/Video/DeviceSettingsDialog", () => ({
  __esModule: true,
  default: (props: Record<string, unknown>) => {
    mockDeviceSettings(props);
    return null;
  },
}));
jest.mock("../../components/Utils/NostrUtilsGlobal", () => ({ fetchMetadata: jest.fn().mockResolvedValue(null) }));

const device = (deviceId: string, kind: MediaDeviceKind, label: string) =>
  ({ deviceId, kind, label, groupId: "g", toJSON: () => ({}) }) as MediaDeviceInfo;

const getUserMedia = jest.fn();

beforeEach(() => {
  mockNavigate.mockReset();
  localStorage.clear();
  sessionStorage.clear();
  getUserMedia.mockReset().mockResolvedValue({ getTracks: () => [], getAudioTracks: () => [], getVideoTracks: () => [] });
  Object.defineProperty(navigator, "mediaDevices", {
    configurable: true,
    value: {
      getUserMedia,
      enumerateDevices: jest.fn().mockResolvedValue([
        device("mic-1", "audioinput", "Mic One"),
        device("mic-2", "audioinput", "Mic Two"),
        device("cam-1", "videoinput", "Front Cam"),
      ]),
    },
  });
  class FakeAudioContext {
    createMediaStreamSource() {
      return { connect: jest.fn() };
    }
    createAnalyser() {
      return { fftSize: 0, frequencyBinCount: 8, getByteFrequencyData: jest.fn() };
    }
    close() {
      return Promise.resolve();
    }
  }
  (globalThis as unknown as { AudioContext: unknown }).AudioContext = FakeAudioContext;
  jest.spyOn(window, "requestAnimationFrame").mockImplementation(() => 0);
  Object.defineProperty(HTMLMediaElement.prototype, "play", { configurable: true, value: jest.fn().mockResolvedValue(undefined) });
});

afterEach(() => {
  jest.restoreAllMocks();
});

const renderPreview = (props: Partial<ComponentProps<typeof JoinSessionPreview>> = {}) =>
  render(
    <JoinSessionPreview open room="42" counterpartName="Saul Goodman" date="Oct 19" time="2:00 PM" onClose={jest.fn()} {...props} />,
  );

describe("JoinSessionPreview", () => {
  it("starts a client's consultation and remembers the always-show choice", async () => {
    const user = userEvent.setup();
    renderPreview();
    await user.click(screen.getByRole("checkbox", { name: "Always show this preview" }));
    await user.click(screen.getByRole("button", { name: /Start consultation/ }));
    expect(mockNavigate).toHaveBeenCalledWith("/session/42");
    expect(localStorage.getItem("session.alwaysShowPreview")).toBe("false");
  });

  it("starts a lawyer's consultation on the admin path", async () => {
    const user = userEvent.setup();
    renderPreview({ viewerRole: "lawyer" });
    await user.click(screen.getByRole("button", { name: /Start consultation/ }));
    expect(mockNavigate).toHaveBeenCalledWith("/session/42?role=admin");
  });

  it("shows the session details under the title and the time limit under the preview", () => {
    renderPreview();
    expect(screen.getByText("Oct 19 · 2:00 PM · Privileged & confidential")).toBeInTheDocument();
    expect(screen.getByText(/60-minute limit/)).toBeInTheDocument();
    expect(screen.getByText(/warning 10 minutes before/)).toBeInTheDocument();
    expect(screen.getByText(/closes at 80 minutes/)).toBeInTheDocument();
  });

  it("lists microphones on the mic button and switches to the one chosen", async () => {
    const user = userEvent.setup();
    renderPreview();
    await user.click(await screen.findByRole("button", { name: "Choose microphone" }));
    const menu = await screen.findByRole("menu");
    expect(within(menu).getByRole("menuitemradio", { name: "Mic One" })).toHaveAttribute("aria-checked", "true");
    expect(within(menu).getByRole("menuitem", { name: "Test microphone" })).toBeInTheDocument();

    await user.click(within(menu).getByRole("menuitemradio", { name: "Mic Two" }));
    await waitFor(() => expect(screen.queryByRole("menu")).not.toBeInTheDocument());
    await waitFor(() =>
      expect(getUserMedia).toHaveBeenLastCalledWith(expect.objectContaining({ audio: { deviceId: { ideal: "mic-2" } } })),
    );

    await user.click(screen.getByRole("button", { name: "Choose microphone" }));
    expect(await screen.findByRole("menuitemradio", { name: "Mic Two" })).toHaveAttribute("aria-checked", "true");
  });

  it("lists cameras on the camera button", async () => {
    const user = userEvent.setup();
    renderPreview();
    await user.click(await screen.findByRole("button", { name: "Choose camera" }));
    expect(await screen.findByRole("menuitemradio", { name: "Front Cam" })).toBeInTheDocument();
  });

  it("opens device settings as a smaller dialog on top of the preview", async () => {
    const user = userEvent.setup();
    renderPreview();
    await user.click(screen.getByRole("button", { name: "Device settings" }));
    expect(mockDeviceSettings).toHaveBeenLastCalledWith(expect.objectContaining({ open: true, compact: true }));
  });

  it("names the mic and camera toggles for what a click will do", async () => {
    const user = userEvent.setup();
    renderPreview();
    await user.click(screen.getByRole("button", { name: "Turn off microphone" }));
    expect(screen.getByRole("button", { name: "Turn on microphone" })).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Turn off camera" }));
    expect(screen.getByRole("button", { name: "Turn on camera" })).toBeInTheDocument();
    expect(screen.getByText("Camera is off")).toBeVisible();
  });
});
