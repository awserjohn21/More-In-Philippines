import { MemoryRouter, Route, Routes, useLocation } from "react-router-dom";
import { fireEvent, render, screen } from "@testing-library/react";
import { useAppNavigate, useIsEmbedded } from "../../hooks/useAppNavigate";

function Probe({ to }: { to: string | number }) {
  const navigate = useAppNavigate();
  const embedded = useIsEmbedded();
  const location = useLocation();
  return (
    <>
      <button onClick={() => navigate(to as string)}>go</button>
      <span data-testid="where">{location.pathname + location.search}</span>
      <span data-testid="embedded">{String(embedded)}</span>
    </>
  );
}

function renderAt(start: string, to: string) {
  return render(
    <MemoryRouter initialEntries={[start]}>
      <Routes>
        <Route path="*" element={<Probe to={to} />} />
      </Routes>
    </MemoryRouter>,
  );
}

describe("useAppNavigate", () => {
  it("keeps an embedded user under /app", () => {
    renderAt("/app/admin/dashboard", "/admin/bookings/12");
    expect(screen.getByTestId("embedded").textContent).toBe("true");
    fireEvent.click(screen.getByText("go"));
    expect(screen.getByTestId("where").textContent).toBe("/app/admin/bookings/12");
  });

  it("navigates normally outside the embed", () => {
    renderAt("/admin/dashboard", "/admin/bookings/12");
    expect(screen.getByTestId("embedded").textContent).toBe("false");
    fireEvent.click(screen.getByText("go"));
    expect(screen.getByTestId("where").textContent).toBe("/admin/bookings/12");
  });

  it("does not rewrite targets that are not mirrored", () => {
    renderAt("/app/home", "/session/abc?role=admin");
    fireEvent.click(screen.getByText("go"));
    expect(screen.getByTestId("where").textContent).toBe("/session/abc?role=admin");
  });
});
