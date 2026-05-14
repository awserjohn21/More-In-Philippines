import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Route, Routes } from "react-router-dom";

import SessionPage from "../../components/SessionPage";

const mockJoinRoom = jest.fn();
const mockLeaveRoom = jest.fn((_roomId: string, onSuccess: () => void) => {
  onSuccess();
});
const mockHandleEndCall = jest.fn(
  (
    room: string | undefined,
    _role: string | null,
    _navigate: unknown,
    _clearYjsContent: () => void,
    leaveRoomFn: (roomId: string, cb: () => void) => void
  ) => {
    if (room) {
      leaveRoomFn(room, () => undefined);
    }
  }
);

jest.mock("react-bootstrap", () => {
  const Modal = Object.assign(
    ({ show, children }: { show: boolean; children: React.ReactNode }) =>
      show ? <div role="dialog">{children}</div> : null,
    {
      Header: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
      Title: ({ children }: { children: React.ReactNode }) => <h2>{children}</h2>,
      Body: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
      Footer: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
    }
  );

  return {
    Container: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
    Row: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
    Col: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
    Modal,
    Button: ({ children, onClick }: { children: React.ReactNode; onClick?: () => void }) => (
      <button onClick={onClick}>{children}</button>
    ),
    Form: {
      Control: ({
        value,
        onChange,
        onKeyDown,
        placeholder,
        type,
      }: {
        value: string;
        onChange: (event: { target: { value: string } }) => void;
        onKeyDown: (event: { key: string }) => void;
        placeholder?: string;
        type?: string;
      }) => (
        <input
          value={value}
          onChange={(e) => onChange({ target: { value: e.target.value } })}
          onKeyDown={(e) => onKeyDown({ key: e.key })}
          placeholder={placeholder}
          type={type}
        />
      ),
    },
  };
});

jest.mock("../../components/Quill/QuillEditor", () => ({
  __esModule: true,
  default: () => <div>Quill Editor</div>,
}));
jest.mock("../../components/Video/VideoConference", () => ({
  __esModule: true,
  default: () => <div>Video Conference</div>,
}));
jest.mock("../../components/Admin/Sidebar/Sidebar", () => ({
  __esModule: true,
  default: () => <div>Admin Sidebar</div>,
}));
jest.mock("../../components/Chat/Chat", () => ({
  __esModule: true,
  default: () => <div>Chat Sidebar</div>,
}));

jest.mock("../../components/States/QuillStates", () => ({
  useQuillState: (selector: (state: { clearYjsContent: () => void }) => () => void) =>
    selector({ clearYjsContent: jest.fn() }),
}));

jest.mock("../../components/Utils/RoomUtils", () => ({
  useEndCall: () => ({ handleEndCall: mockHandleEndCall }),
  leaveRoomBeacon: jest.fn(),
  leaveRoom: (roomId: string, onSuccess: () => void) => mockLeaveRoom(roomId, onSuccess),
  joinRoom: (roomId: string) => mockJoinRoom(roomId),
}));

describe("SessionPage participant name persistence", () => {
  const roomId = "room-123";
  const storageKey = `session.userName.${roomId}`;

  const renderSessionPage = () =>
    render(
      <MemoryRouter initialEntries={[`/session/${roomId}?role=participant`]}>
        <Routes>
          <Route path="/session/:room" element={<SessionPage />} />
        </Routes>
      </MemoryRouter>
    );

  beforeEach(() => {
    jest.clearAllMocks();
    sessionStorage.clear();
  });

  it("restores saved participant name after refresh and auto-joins room", async () => {
    sessionStorage.setItem(storageKey, "Alice");
    mockJoinRoom.mockResolvedValue(undefined);

    renderSessionPage();

    expect(screen.queryByText("Enter Your Name")).not.toBeInTheDocument();
    expect(screen.getByText(/You are:\s*Alice/)).toBeInTheDocument();

    await waitFor(() => {
      expect(mockJoinRoom).toHaveBeenCalledWith(roomId);
    });
  });

  it("clears saved participant name on explicit Leave Call", async () => {
    sessionStorage.setItem(storageKey, "Alice");
    mockJoinRoom.mockResolvedValue(undefined);

    renderSessionPage();

    const user = userEvent.setup();
    await user.click(screen.getByRole("button", { name: "Leave Call" }));

    expect(sessionStorage.getItem(storageKey)).toBeNull();
  });
});
