import { assertWasmUpToDate } from "../../components/Utils/mlsEngine";

const NEW_METHODS = [
	"setDeviceId",
	"createGroupWithMembers",
	"addMembers",
	"mergePendingCommit",
	"alreadyProcessed",
	"createUnsignedKeyPackage",
] as const;

/** A function declaring `n` parameters: the guard reads `Function.length`, nothing else. */
function taking(n: number): () => void {
	return Object.defineProperty(() => {}, "length", { value: n });
}

/** A stand-in for the wasm-bindgen `MlsEngine` prototype, with `omit` left out. */
function engineProto(omit: readonly string[] = []): object {
	const proto: Record<string, unknown> = { createGroup: taking(3) };
	for (const name of NEW_METHODS) {
		if (!omit.includes(name)) proto[name] = () => {};
	}
	return proto;
}

describe("assertWasmUpToDate", () => {
	it("accepts a build with every method the app calls", () => {
		expect(() => assertWasmUpToDate(engineProto())).not.toThrow();
	});

	it("rejects a build from main, naming every missing method and the fix", () => {
		let message = "";
		try {
			assertWasmUpToDate(engineProto(NEW_METHODS));
		} catch (e) {
			message = (e as Error).message;
		}
		for (const name of NEW_METHODS) expect(message).toContain(name);
		expect(message).toContain("npm run build:mls");
	});

	it.each(NEW_METHODS)("rejects a build missing only %s", (name) => {
		expect(() => assertWasmUpToDate(engineProto([name]))).toThrow(name);
	});

	it("still rejects a build whose createGroup takes no group kind", () => {
		const proto = { ...engineProto(), createGroup: taking(2) };
		expect(() => assertWasmUpToDate(proto)).toThrow(/group kind.*npm run build:mls/);
	});
});
