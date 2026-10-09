/**
 * A profile (kind 0) is published to every reachable profile relay. It used to go only to the
 * three fastest of the author's relays, which readers asking a different three never found.
 */

const publish = jest.fn<Promise<string>[], [string[], unknown]>(() => [Promise.resolve("ok")]);
const rankRelays = jest.fn(async (...args: [unknown, string[], number?]) => args[1]);

jest.mock("nostr-tools", () => ({
	SimplePool: jest.fn(() => ({ publish })),
	Relay: { connect: jest.fn() },
	nip19: { decode: jest.fn(() => ({ type: "nsec", data: new Uint8Array(32) })) },
	getPublicKey: jest.fn(() => "pubkey"),
	finalizeEvent: jest.fn((event: unknown) => event),
	kinds: { Metadata: 0 },
}));

jest.mock("../../components/Utils/relayScoring", () => ({
	rankRelays: (...args: [unknown, string[], number?]) => rankRelays(...args),
}));

jest.mock("../../components/States/NostrStates", () => ({
	useNostrState: { getState: () => ({ relays: [], servers: [], serverType: "s3" }) },
	isRetiredRelay: () => false,
}));

jest.mock("../../components/Utils/AuthContext", () => ({
	getNamespacedAccountInfo: jest.fn(() => ({})),
}));

import { publishMetadata } from "../../components/Utils/NostrUtilsMan";
import { profileRelays } from "../../components/Utils/NostrUtilsGlobal";

describe("publishMetadata", () => {
	beforeEach(() => jest.clearAllMocks());

	it("publishes to every reachable profile relay, not a fastest-three slice", async () => {
		await publishMetadata("nsec1test", { displayName: "Ana" });

		expect(rankRelays).toHaveBeenCalledWith(expect.anything(), profileRelays(), profileRelays().length);
		expect(publish).toHaveBeenCalledTimes(1);
		expect(publish.mock.calls[0][0]).toEqual(profileRelays());
		expect(publish.mock.calls[0][0].length).toBeGreaterThan(3);
	});
});
