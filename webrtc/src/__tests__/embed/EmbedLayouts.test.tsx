import type { ReactElement } from "react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { render, screen } from "@testing-library/react";
import { EmbedClientLayout, EmbedLawyerLayout } from "../../components/Routes/EmbedLayouts";

jest.mock("../../components/Screening/ProBonoDownloadReminder", () => ({
  __esModule: true,
  default: () => <div>probono-reminder</div>,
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
