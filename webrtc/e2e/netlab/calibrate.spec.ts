// Proves each pretend home's router behaves as labelled (normal home, strict, UDP blocked, 443 only)
// before any call is measured; if one does not, no call test runs, because its results would be
// wrong. This runs first in every network lab run, after `e2e/netlab/up.sh`.
import { expect, test } from "@playwright/test";
import { HOMES, LABELLED_MODE, probe, resetRouters, type BotId, type Home, type NatProbe } from "./support/lab";

const EXPECTED: Record<Home, NatProbe> = {
  h1: { mapping: "endpoint-independent", tcp3478: true, tcp443: true },
  h2: { mapping: "endpoint-independent", tcp3478: true, tcp443: true },
  h3: { mapping: "endpoint-dependent", tcp3478: true, tcp443: true },
  h4: { mapping: "udp-blocked", tcp3478: true, tcp443: true },
  h5: { mapping: "udp-blocked", tcp3478: false, tcp443: true },
};

test.beforeAll(resetRouters);

for (const home of HOMES) {
  test(`${home} router behaves as ${LABELLED_MODE[home]}`, async () => {
    const r = await probe(`${home}a` as BotId);
    test.info().annotations.push({ type: "probe", description: JSON.stringify(r) });
    expect({ mapping: r.mapping, tcp3478: r.tcp3478, tcp443: r.tcp443 }).toEqual(EXPECTED[home]);
  });
}
