// Controls the network lab from the tests: which kind of router each pretend home has, how bad its
// connection is, and the Chrome each participant runs. If the lab is not up, the first call fails
// with "No such container" or a refused connection. This runs during every network lab test.
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { chromium, type Browser } from "@playwright/test";

const run = promisify(execFile);

export type Home = "h1" | "h2" | "h3" | "h4" | "h5";
export type RouterMode = "nat" | "strict" | "udp-blocked" | "tcp443-only";
export type BotId = "h1a" | "h1b" | "h2a" | "h3a" | "h4a" | "h5a";

export interface NatProbe {
  mapping: "endpoint-independent" | "endpoint-dependent" | "udp-blocked";
  tcp3478: boolean;
  tcp443: boolean;
}

export const HOMES: Home[] = ["h1", "h2", "h3", "h4", "h5"];

/** What each home's router is set to when the lab starts (docker-compose.netlab.yaml). */
export const LABELLED_MODE: Record<Home, RouterMode> = {
  h1: "nat",
  h2: "nat",
  h3: "strict",
  h4: "udp-blocked",
  h5: "tcp443-only",
};

const ROUTER_IP: Record<Home, string> = {
  h1: "203.0.113.101",
  h2: "203.0.113.102",
  h3: "203.0.113.103",
  h4: "203.0.113.104",
  h5: "203.0.113.105",
};

/** The bot's port on its router; the router forwards it to the bot's Chrome. */
const CONTROL_PORT: Record<BotId, number> = {
  h1a: 3001, h1b: 3002, h2a: 3001, h3a: 3001, h4a: 3001, h5a: 3001,
};

export const APP_ORIGIN = "https://app.lab.test";

export const homeOf = (bot: BotId): Home => bot.slice(0, 2) as Home;

async function docker(...args: string[]): Promise<string> {
  const { stdout } = await run("docker", args, { maxBuffer: 16 * 1024 * 1024 });
  return stdout;
}

export async function setRouterMode(home: Home, mode: RouterMode): Promise<void> {
  await docker("exec", `netlab-router-${home}`, "router.sh", "mode", mode);
}

/** Applies `tc netem` arguments to the home's connection in both directions. */
export async function impair(home: Home, netem: string): Promise<void> {
  await docker("exec", `netlab-router-${home}`, "router.sh", "impair", netem);
}

export async function clearImpair(home: Home): Promise<void> {
  await docker("exec", `netlab-router-${home}`, "router.sh", "clear");
}

/** Every router back to its label with no impairment, so one test's setup never leaks into the next. */
export async function resetRouters(): Promise<void> {
  for (const home of HOMES) {
    await setRouterMode(home, LABELLED_MODE[home]);
    await clearImpair(home);
  }
}

export async function probe(bot: BotId): Promise<NatProbe> {
  const out = await docker("exec", `netlab-bot-${bot}`, "node", "/bot/natprobe.mjs");
  return JSON.parse(out.trim().split("\n").pop() ?? "{}") as NatProbe;
}

export async function connectBot(bot: BotId): Promise<Browser> {
  return chromium.connect(`ws://${ROUTER_IP[homeOf(bot)]}:${CONTROL_PORT[bot]}/bot`, { timeout: 30_000 });
}

/** The relay's own log since `since` (ISO time), for allocation and quota failures. */
export async function coturnLog(since: string): Promise<string> {
  const { stdout, stderr } = await run("docker", ["logs", "--since", since, "netlab-coturn"], {
    maxBuffer: 64 * 1024 * 1024,
  });
  return stdout + stderr;
}
