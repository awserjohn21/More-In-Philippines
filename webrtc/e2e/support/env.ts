// Reads the settings the browser tests need from the gitignored .env.e2e file.
// If a required one is missing the run stops straight away and names it, rather than
// failing later on a login box left empty. This runs when someone starts `npm run e2e`.
import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";

export interface E2eEnv {
  baseUrl: string;
  clientNsec: string;
  lawyerNsec: string;
  lawyerId: number;
  mockStorage: boolean;
}

// package.json is "type": "module", so there is no __dirname here.
const ENV_FILE = fileURLToPath(new URL("../../.env.e2e", import.meta.url));

let loaded = false;
function loadEnvFileOnce(): void {
  if (loaded) return;
  loaded = true;
  // loadEnvFile never overrides a variable already set, so a one-off `E2E_MOCK_STORAGE=1 npm run e2e` wins.
  if (existsSync(ENV_FILE)) process.loadEnvFile(ENV_FILE);
}

/** Separate from `e2eEnv` because the Playwright config needs the origin before any secret is checked. */
export function e2eBaseUrl(): string {
  loadEnvFileOnce();
  return process.env.E2E_BASE_URL || "https://localhost:5173";
}

function required(name: string): string {
  const value = process.env[name]?.trim();
  if (!value) throw new Error(`Missing ${name} in webrtc/.env.e2e (copy .env.e2e.example)`);
  return value;
}

export function e2eEnv(): E2eEnv {
  loadEnvFileOnce();
  const lawyerId = Number(required("E2E_LAWYER_ID"));
  if (!Number.isInteger(lawyerId) || lawyerId <= 0) {
    throw new Error("E2E_LAWYER_ID in webrtc/.env.e2e must be a positive whole number");
  }
  return {
    baseUrl: e2eBaseUrl(),
    clientNsec: required("E2E_CLIENT_NSEC"),
    lawyerNsec: required("E2E_LAWYER_NSEC"),
    lawyerId,
    mockStorage: process.env.E2E_MOCK_STORAGE === "1",
  };
}
