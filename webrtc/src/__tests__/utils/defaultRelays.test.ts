import { DEFAULT_RELAYS, loadDefaultRelays } from "../../components/Utils/defaultRelays";

const builtIn = [...DEFAULT_RELAYS];
const respond = (ok: boolean, body: unknown) =>
  (global.fetch = jest.fn(async () => ({ ok, json: async () => body })) as unknown as typeof fetch);

afterEach(() => DEFAULT_RELAYS.splice(0, DEFAULT_RELAYS.length, ...builtIn));

test("swaps in the server's list", async () => {
  respond(true, ["wss://a.example", "wss://b.example"]);
  expect(await loadDefaultRelays()).toEqual(["wss://a.example", "wss://b.example"]);
  expect(DEFAULT_RELAYS).toEqual(["wss://a.example", "wss://b.example"]);
});

test.each([
  ["an error status", false, ["wss://a.example"]],
  ["an empty list", true, []],
  ["a non-wss entry", true, ["http://a.example"]],
  ["a non-array body", true, { relays: [] }],
])("keeps the built-in list on %s", async (_name, ok, body) => {
  respond(ok, body);
  expect(await loadDefaultRelays()).toBeNull();
  expect(DEFAULT_RELAYS).toEqual(builtIn);
});

test("keeps the built-in list when the request fails", async () => {
  global.fetch = jest.fn(async () => { throw new Error("offline"); }) as unknown as typeof fetch;
  expect(await loadDefaultRelays()).toBeNull();
  expect(DEFAULT_RELAYS).toEqual(builtIn);
});
