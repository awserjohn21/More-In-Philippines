import { render, screen } from "@testing-library/react";
import LawyerSignupGate from "../../components/Admin/Auth/signup/LawyerSignupGate";
import { parseWebLawyerSignup } from "../../config/webLawyerSignupFlag";

jest.mock("../../components/States/BrandingState", () => ({ useProductName: () => "TestFirm" }));

let mockEnabled = true;
jest.mock("../../config/api", () => ({
  get WEB_LAWYER_SIGNUP_ENABLED() {
    return mockEnabled;
  },
}), { virtual: true });

describe("parseWebLawyerSignup", () => {
  it.each([undefined, "", "true", "1", "TRUE", "yes"])("%p is on", (v) => {
    expect(parseWebLawyerSignup(v)).toBe(true);
  });
  it.each(["false", "0", " False "])("%p is off", (v) => {
    expect(parseWebLawyerSignup(v)).toBe(false);
  });
});

describe("LawyerSignupGate", () => {
  it("renders the signup when on", () => {
    mockEnabled = true;
    render(<LawyerSignupGate><div>signup wizard</div></LawyerSignupGate>);
    expect(screen.getByText("signup wizard")).toBeInTheDocument();
  });

  it("shows the app notice with the product name when off", () => {
    mockEnabled = false;
    render(<LawyerSignupGate><div>signup wizard</div></LawyerSignupGate>);
    expect(screen.queryByText("signup wizard")).not.toBeInTheDocument();
    expect(screen.getByRole("heading", { name: /now happens in the TestFirm app/i })).toBeInTheDocument();
  });
});
