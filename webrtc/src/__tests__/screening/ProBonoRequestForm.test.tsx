import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";

import ProBonoRequestForm from "../../components/Screening/ProBonoRequestForm";
import { createScreeningSubmission } from "../../components/Screening/screeningApi";
import { extractApiError } from "../../components/Utils/apiClient";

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

const SOURCE = "Part-time cleaning work";
const INCOME = "JPY 90,000";
const PROBLEM = "My landlord kept my deposit and stopped answering.";
const WHY = "I lost my job in August and support two children.";
const REASON =
  `Source/s of income: ${SOURCE}\nCombined monthly family income: ${INCOME}\n` +
  `Legal aid sought: ${PROBLEM}\nExplanation: ${WHY}`;

function renderForm(props: Partial<React.ComponentProps<typeof ProBonoRequestForm>> = {}) {
  return render(
    <ProBonoRequestForm
      country="JP"
      lawyerId={106}
      lawyerCard={<div>Atty. Reyes card</div>}
      embedded={false}
      onChangeCountry={() => {}}
      onSubmitted={() => {}}
      onDirtyChange={() => {}}
      {...props}
    />,
  );
}

const sourceBox = () => screen.getByLabelText(/Source\/s of income/);
const incomeBox = () => screen.getByLabelText(/Combined monthly family income/);
const problemBox = () => screen.getByLabelText(/Legal aid sought/);
const whyBox = () => screen.getByLabelText(/Explain why you can't pay for a lawyer/);
const review = () => fireEvent.click(screen.getByRole("button", { name: "Review your request" }));
const sendNow = () => fireEvent.click(screen.getByRole("button", { name: "Send request" }));
const fillRequired = () => {
  fireEvent.change(sourceBox(), { target: { value: SOURCE } });
  fireEvent.change(incomeBox(), { target: { value: INCOME } });
  fireEvent.change(problemBox(), { target: { value: PROBLEM } });
  fireEvent.change(whyBox(), { target: { value: WHY } });
};

beforeEach(() => {
  jest.clearAllMocks();
  (createScreeningSubmission as jest.Mock).mockImplementation(() => Promise.resolve({ id: 7 }));
});

describe("the Pro Bono form for a client outside the Philippines", () => {
  it("follows the Annex B declaration: its sections, labels, N/A rule and family note, in English", () => {
    renderForm();
    expect(screen.getByText("Atty. Reyes card")).toBeInTheDocument();
    expect(screen.getByText(/Based in 🇯🇵 Japan/)).toBeInTheDocument();
    expect(screen.getByText(/Put N\/A in any box that does not apply to you/)).toBeInTheDocument();
    expect(screen.getByText(/Brief Description of the Legal Aid Services Sought/)).toBeInTheDocument();
    expect(screen.getByText(/Explanation of Applicable Ground/)).toBeInTheDocument();
    expect(screen.getByText(/Supporting Documents Presented, if any/)).toBeInTheDocument();
    expect(screen.getByText(/includes the parents, sibling\/s, spouse, and child\/children of the applicant/)).toBeInTheDocument();
    expect(screen.getByPlaceholderText(/My landlord kept my deposit/)).toBeInTheDocument();
    expect(screen.getByText("0 of 4 required answers done")).toBeInTheDocument();
  });

  it("the Tagalog toggle swaps in the verified wording and back", () => {
    renderForm();
    fireEvent.click(screen.getByRole("button", { name: "Tagalog" }));
    expect(screen.getByLabelText(/Kabuhayan \/ Trabaho/)).toBeInTheDocument();
    expect(screen.getByLabelText(/Buwanang kita ng pamilya/)).toBeInTheDocument();
    expect(screen.getByLabelText(/Tulong legal na hinihiling/)).toBeInTheDocument();
    expect(screen.getByLabelText(/Kalagayang pinansyal ng aplikante/)).toBeInTheDocument();
    expect(screen.getByText(/Mga Personal na Detalye/)).toBeInTheDocument();
    expect(screen.getByText(/Kabilang sa “pamilya” ang mga magulang/)).toBeInTheDocument();
    expect(screen.getByText(/Isulat ang N\/A sa kahon na hindi naaangkop sa inyo/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "English" }));
    expect(screen.getByLabelText(/Source\/s of income/)).toBeInTheDocument();
  });

  it("Review with missing answers shows a summary, focuses it, marks the fields and sends nothing", () => {
    renderForm();
    review();
    const summary = screen.getByRole("alert");
    expect(summary).toHaveFocus();
    expect(within(summary).getByText("Please fix these before you continue:")).toBeInTheDocument();
    expect(within(summary).getByText("Tell the lawyer what legal help you need.")).toBeInTheDocument();
    expect(problemBox()).toHaveAttribute("aria-invalid", "true");
    expect(screen.queryByText("Check your answers")).not.toBeInTheDocument();
    expect(createScreeningSubmission).not.toHaveBeenCalled();
  });

  it("nothing is marked before the first review, a summary line jumps to its field, and it clears when fixed", () => {
    renderForm();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    review();
    fireEvent.click(within(screen.getByRole("alert")).getByRole("button", { name: "Tell the lawyer what legal help you need." }));
    expect(problemBox()).toHaveFocus();
    fillRequired();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("accepts N/A for the income answers", () => {
    renderForm();
    fireEvent.change(sourceBox(), { target: { value: "N/A" } });
    fireEvent.change(incomeBox(), { target: { value: "N/A" } });
    fireEvent.change(problemBox(), { target: { value: PROBLEM } });
    fireEvent.change(whyBox(), { target: { value: WHY } });
    review();
    expect(screen.getByText("Check your answers")).toBeInTheDocument();
  });

  it("Review with complete answers shows the check screen, and Edit and Go back keep the answers", () => {
    renderForm();
    fillRequired();
    review();
    expect(screen.getByText("Check your answers")).toBeInTheDocument();
    expect(screen.getByText("This is what the lawyer will read.")).toBeInTheDocument();
    for (const text of [SOURCE, INCOME, PROBLEM, WHY]) expect(screen.getByText(text)).toBeInTheDocument();
    expect(screen.getByText("Not given")).toBeInTheDocument();
    expect(createScreeningSubmission).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole("button", { name: "Edit Legal aid sought" }));
    expect(problemBox()).toHaveValue(PROBLEM);
    expect(problemBox()).toHaveFocus();
    review();
    fireEvent.click(screen.getByRole("button", { name: "Go back and edit" }));
    expect(sourceBox()).toHaveValue(SOURCE);
  });

  it("Send posts the composed reason with the lawyer and location, then hands over to the page", async () => {
    const onSubmitted = jest.fn();
    renderForm({ onSubmitted });
    fillRequired();
    review();
    sendNow();
    await waitFor(() => expect(onSubmitted).toHaveBeenCalledWith({ id: 7 }));
    expect(createScreeningSubmission).toHaveBeenCalledWith({
      lawyer_id: 106,
      reason: REASON,
      location_check: "outside_philippines",
    });
  });

  it("a server error stays on the check screen with the answers and shows the message", async () => {
    (createScreeningSubmission as jest.Mock).mockImplementationOnce(() => Promise.reject(new Error("x")));
    (extractApiError as jest.Mock).mockReturnValueOnce("Lawyer is unavailable");
    renderForm();
    fillRequired();
    review();
    sendNow();
    await waitFor(() => expect(mockShowAlert).toHaveBeenCalledWith("Lawyer is unavailable", "danger"));
    expect(screen.getByText("Check your answers")).toBeInTheDocument();
    expect(screen.getByText(PROBLEM)).toBeInTheDocument();
  });

  it("on a country-change error calls onCountryMismatch and warns", async () => {
    const onCountryMismatch = jest.fn();
    (createScreeningSubmission as jest.Mock).mockImplementationOnce(() => Promise.reject(new Error("x")));
    (extractApiError as jest.Mock).mockReturnValueOnce("certificate_key is required");
    renderForm({ onCountryMismatch });
    fillRequired();
    review();
    sendNow();
    await waitFor(() => expect(onCountryMismatch).toHaveBeenCalled());
    expect(mockShowAlert).toHaveBeenCalledWith(expect.stringMatching(/country was changed/), "warning");
  });

  it("prefillReason fills the answers, and the form reports whether anything is typed", () => {
    const onDirtyChange = jest.fn();
    renderForm({ prefillReason: REASON, onDirtyChange });
    expect(sourceBox()).toHaveValue(SOURCE);
    expect(whyBox()).toHaveValue(WHY);
    expect(onDirtyChange).toHaveBeenLastCalledWith(true);
  });

  it("limits each answer to 1000 characters and shows the counter", () => {
    renderForm();
    expect(problemBox()).toHaveAttribute("maxlength", "1000");
    fireEvent.change(problemBox(), { target: { value: "a".repeat(30) } });
    expect(screen.getByText("30/1000")).toBeInTheDocument();
  });
});
