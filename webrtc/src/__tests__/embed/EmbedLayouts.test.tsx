import { useEffect, type ReactElement } from "react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { act, fireEvent, render, screen } from "@testing-library/react";
import { Drawer } from "@mui/material";
import { pull } from "../../test/touch";
import { EmbedClientLayout, EmbedLawyerLayout } from "../../components/Routes/EmbedLayouts";

jest.mock("../../components/Screening/ProBonoDownloadReminder", () => ({
  __esModule: true,
  default: () => <div>probono-reminder</div>,
}));
jest.mock("../../components/Routes/EmbedOrgHeader", () => ({
  __esModule: true,
  default: () => <div>org-header</div>,
}));
jest.mock("../../components/Admin/LawyerTopBar", () => ({
  __esModule: true,
  default: () => <div>lawyer-top-bar</div>,
}));
jest.mock("../../components/Client/AppTopBar", () => ({
  __esModule: true,
  default: () => <div>client-top-bar</div>,
}));
jest.mock("../../components/Chat/NewMessageCard", () => ({
  NewMessageCard: () => <div>new-message-card</div>,
}));

function renderLayout(layout: ReactElement) {
  return render(
    <MemoryRouter initialEntries={["/app/page"]}>
      <Routes>
        <Route element={layout}>
          <Route path="/app/page" element={<div>page-body</div>} />
        </Route>
      </Routes>
    </MemoryRouter>,
  );
}

describe("embed layouts", () => {
  it("both layouts open with the organization header, above the pro bono warning", () => {
    const { unmount } = renderLayout(<EmbedLawyerLayout />);
    const header = screen.getByText("org-header");
    expect(header.compareDocumentPosition(screen.getByText("probono-reminder")) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(header.compareDocumentPosition(screen.getByText("page-body")) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    unmount();
    renderLayout(<EmbedClientLayout />);
    expect(screen.getByText("org-header")).toBeInTheDocument();
  });

  it("lawyer layout renders the page and the pro bono warning, with no bar or message card", () => {
    renderLayout(<EmbedLawyerLayout />);
    expect(screen.getByText("page-body")).toBeInTheDocument();
    expect(screen.getByText("probono-reminder")).toBeInTheDocument();
    expect(screen.queryByText("lawyer-top-bar")).not.toBeInTheDocument();
    expect(screen.queryByText("new-message-card")).not.toBeInTheDocument();
  });

  it("client layout renders only the page", () => {
    renderLayout(<EmbedClientLayout />);
    expect(screen.getByText("page-body")).toBeInTheDocument();
    expect(screen.queryByText("client-top-bar")).not.toBeInTheDocument();
    expect(screen.queryByText("new-message-card")).not.toBeInTheDocument();
    expect(screen.queryByText("probono-reminder")).not.toBeInTheDocument();
  });
});

let mounts = 0;
function CountingPage({ children }: { children?: ReactElement }) {
  useEffect(() => { mounts += 1; }, []);
  return <div data-testid="page">{children}</div>;
}

function renderPullable(path: string, page: ReactElement) {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <Routes>
        <Route element={<EmbedLawyerLayout />}>
          <Route path={path} element={page} />
        </Route>
      </Routes>
    </MemoryRouter>,
  );
}

const pullAndSettle = async (target: Element) => {
  pull(target, 160);
  await act(async () => { await Promise.resolve(); });
};

describe("pull to refresh in the embed layouts", () => {
  beforeEach(() => { mounts = 0; });

  it("a pull remounts the page so it loads again", async () => {
    renderPullable("/app/admin/dashboard", <CountingPage />);
    expect(mounts).toBe(1);
    await pullAndSettle(screen.getByTestId("page"));
    expect(mounts).toBe(2);
  });

  it("does not throw away typing in a form", async () => {
    renderPullable("/app/book/7", <CountingPage><input aria-label="reason" /></CountingPage>);
    fireEvent.input(screen.getByLabelText("reason"), { target: { value: "unpaid wages" } });
    await pullAndSettle(screen.getByTestId("page"));
    expect(mounts).toBe(1);
  });

  it("still refreshes after typing in a search box", async () => {
    renderPullable("/app/lawyers", <CountingPage><input type="search" aria-label="search" /></CountingPage>);
    fireEvent.input(screen.getByLabelText("search"), { target: { value: "cruz" } });
    await pullAndSettle(screen.getByTestId("page"));
    expect(mounts).toBe(2);
  });

  it("ignores a pull inside a drawer opened from the page", async () => {
    renderPullable("/app/admin/counsel", (
      <CountingPage><Drawer open anchor="bottom"><div data-testid="drawer-body">refer</div></Drawer></CountingPage>
    ));
    await pullAndSettle(screen.getByTestId("drawer-body"));
    expect(mounts).toBe(1);
  });

  it("leaves the profile page alone, which belongs to the app", async () => {
    renderPullable("/app/profile", <CountingPage />);
    await pullAndSettle(screen.getByTestId("page"));
    expect(mounts).toBe(1);
  });
});
