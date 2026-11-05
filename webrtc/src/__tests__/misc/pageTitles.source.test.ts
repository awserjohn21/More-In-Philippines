// Each page with a fixed tab title names itself. These pages are too heavy to render here, so
// this reads the source: it catches a title that is dropped, mistyped or moved to another page.
// Pages whose title depends on their data have rendered tests of their own (Profile,
// BookingDetailPage, LawyerScreeningQueuePage, CertificateScreeningPage).
import { readFileSync } from "fs";
import { resolve } from "path";

const PAGES: [file: string, label: string][] = [
  ["Admin/AdminMain.tsx", "Dashboard"],
  ["Admin/Calendar/LawyerCalendar.tsx", "Schedule"],
  ["Admin/Clients/ClientsPage.tsx", "Clients"],
  ["Admin/Messages/LawyerMessages.tsx", "Chat"],
  ["Admin/Counsel/CounselPage.tsx", "Counsel"],
  ["Admin/Gain/GainPage.tsx", "Gain"],
  ["Admin/Auth/signup/LawyerSignupGate.tsx", "Lawyer sign-up"],
  ["Client/Home.tsx", "Dashboard"],
  ["Client/Consultations.tsx", "My Consultations"],
  ["Client/ClientMessages.tsx", "Messages"],
  ["Client/BookingPage.tsx", "Book a Lawyer"],
  ["Client/Calendar/calendar.tsx", "Lawyer Schedule"],
  ["Client/Calendar/PaymentReturn.tsx", "Payment"],
  ["Auth/UnifiedLogin.tsx", "Sign in"],
  ["Client/Auth/CSignup.tsx", "Create an account"],
  ["Client/Auth/CGenerateKey.tsx", "Save your secret key"],
];

test.each(PAGES)("%s names its tab %p", (file, label) => {
  const source = readFileSync(resolve(__dirname, "../../components", file), "utf8");
  expect(source).toMatch(/import \{[^}]*\busePageTitle\b[^}]*\} from ["'][./]+\/?(?:Chat\/)?[^"']*unreadTitle["']/);
  expect(source).toContain(`usePageTitle("${label}")`);
});
