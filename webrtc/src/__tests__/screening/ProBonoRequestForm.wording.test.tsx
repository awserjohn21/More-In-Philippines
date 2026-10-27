import { fireEvent, render, screen, waitFor } from "@testing-library/react";

import ProBonoRequestForm from "../../components/Screening/ProBonoRequestForm";

const mockShowAlert = jest.fn();
jest.mock("../../components/Utils/AlertContext", () => ({
  __esModule: true,
  showAlert: (...a: unknown[]) => mockShowAlert(...a),
}));

jest.mock("../../components/Screening/screeningApi", () => ({
  __esModule: true,
  createScreeningSubmission: jest.fn(() => Promise.resolve({ id: 7 })),
}));

jest.mock("../../components/Utils/accountCountry", () => ({
  __esModule: true,
  checkLocation: jest.fn(() => Promise.resolve("outside_philippines")),
}));

jest.mock("../../components/Utils/apiClient", () => ({
  __esModule: true,
  extractApiError: jest.fn(() => "error"),
}));

function renderForm() {
  return render(
    <ProBonoRequestForm
      country="JP"
      lawyers={[{ id: 106, name: "Atty. Reyes", npub: "npub1lawyer" } as never]}
      loadingLawyers={false}
      initialLawyerId="106"
      onChangeCountry={() => {}}
      onSubmitted={() => {}}
    />,
  );
}

describe("the Pro Bono form for a client outside the Philippines", () => {
  it("says what Pro Bono asks for there, the same way as for any country, and what happens next", () => {
    renderForm();

    expect(screen.getByText(/Based in 🇯🇵 Japan\. Pro Bono here asks for a short note about your situation\./)).toBeInTheDocument();
    expect(screen.getByText(/Describe your situation, for example your income and the legal problem/)).toBeInTheDocument();
    expect(screen.getByText(/If they approve it, your Pro Bono code appears in MoreInLaw/)).toBeInTheDocument();
  });

  it("names the lawyer when the request is sent", async () => {
    renderForm();
    fireEvent.change(screen.getByLabelText("Why are you asking for Pro Bono?"), {
      target: { value: "I lost my job and cannot pay a lawyer." },
    });
    fireEvent.click(screen.getByRole("button", { name: "Send request" }));

    await waitFor(() =>
      expect(mockShowAlert).toHaveBeenCalledWith(
        "Request sent to Atty. Reyes. You will be notified when they decide.",
        "success",
      ),
    );
  });
});
