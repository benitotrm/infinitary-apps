import type { HostPageEvents } from "@core/host";
import { describe, expect, it } from "vitest";
import type { ComputerLocation, ComputerPosition } from "./linuxGeoclue";
import {
  AskGrants,
  type ProtocolPage,
  protocolCommands,
  protocolMessage,
  protocolState,
} from "./pageProtocol";

/**
 * A site's location request the captain allowed gets the position of the
 * computer's own location service (docs/task-browser.md, "A site's asks"):
 * the host sets it on the page before the captain's yes lets the request
 * run, moves it as the service moves, and clears it at Return control, so
 * the crewmate never drives a page that reads the computer's position. A
 * no, the core's answer while the crewmate drives, reads nothing.
 *
 * The engine is a stand-in that keeps the commands the host sent it; the
 * computer's service is a stand-in giving GeoClue's own readings of a
 * static source (linuxGeoclue.linux.integration.test.ts reads them from a
 * real GeoClue).
 */

const GREENWICH: ComputerPosition = {
  latitude: 51.4779,
  longitude: -0.0015,
  altitude: 46,
  accuracy: 25,
};
const WESTMINSTER: ComputerPosition = {
  latitude: 51.5007,
  longitude: -0.1246,
  altitude: 11,
  accuracy: 15,
};
const SITE = "https://broker.example";
/** The asking document's context, where its call waits for the host's answer. */
const CONTEXT = 7;

type Sent = { method: string; params: Record<string, unknown> };

/** The computer's location service: a first position, then each move `move` gives, while it follows. */
function service(first: ComputerPosition | undefined) {
  let onMove: ((position: ComputerPosition) => void) | undefined;
  const seen = { follows: 0, stops: 0 };
  const location: ComputerLocation = {
    follow: async (moved) => {
      seen.follows += 1;
      if (!first) return undefined;
      onMove = moved;
      return {
        position: first,
        stop: async () => {
          seen.stops += 1;
        },
      };
    },
  };
  return { location, seen, move: (position: ComputerPosition) => onMove?.(position) };
}

/** A page with the guard in, whose asks the core answers `allow` (the captain's Allow once, or the crewmate's no). */
function page(location: ComputerLocation, allow: () => boolean) {
  const sent: Sent[] = [];
  const events = new Proxy({ onAsk: async () => allow() } as Partial<HostPageEvents>, {
    get: (known, name) => known[name as keyof HostPageEvents] ?? (() => undefined),
  }) as HostPageEvents;
  const shared: ProtocolPage = {
    sendTo: async <T>(method: string, params: Record<string, unknown> = {}) => {
      sent.push({ method, params });
      return {} as T;
    },
    events,
    onRefused: () => undefined,
    allow: () => false,
    grants: new AskGrants(),
    alive: () => true,
    url: () => `${SITE}/sign-in`,
    clipboard: { readText: () => "", keep: () => undefined, clear: () => {}, empty: () => true },
    location,
  };
  const state = protocolState(shared, { width: 800, height: 600 });
  let asks = 0;
  return {
    commands: protocolCommands(shared, state),
    /** The page's `getCurrentPosition` or `watchPosition`, which its guard asks the host about. */
    ask: () => {
      asks += 1;
      protocolMessage(shared, state, "Runtime.bindingCalled", {
        name: state.pickerBinding,
        payload: `ask ${asks} location ${SITE}`,
        executionContextId: CONTEXT,
      });
    },
    /** What the page heard: its location override, and the answer each of its calls got. */
    heard: () =>
      sent.flatMap(({ method, params }): (string | Record<string, unknown>)[] =>
        method.startsWith("Emulation.")
          ? [{ [method]: params }]
          : method === "Runtime.evaluate" && params.contextId === CONTEXT
            ? [
                String(params.expression)
                  .match(/\((\d+), (true|false),/)
                  ?.slice(1)
                  .join(" ") ?? "",
              ]
            : [],
      ),
  };
}

describe("a location request the captain allowed", () => {
  it("reads the computer's position, set before the call runs, moved with it, and cleared at Return control", async () => {
    let allow = false;
    const computer = service(GREENWICH);
    const tab = page(computer.location, () => allow);

    tab.ask();
    await expect.poll(tab.heard).toEqual(["1 false"]);
    expect(computer.seen.follows).toBe(0);

    allow = true;
    tab.ask();
    await expect
      .poll(tab.heard)
      .toEqual(["1 false", { "Emulation.setGeolocationOverride": GREENWICH }, "2 true"]);

    computer.move(WESTMINSTER);
    await expect
      .poll(tab.heard)
      .toEqual([
        "1 false",
        { "Emulation.setGeolocationOverride": GREENWICH },
        "2 true",
        { "Emulation.setGeolocationOverride": WESTMINSTER },
      ]);

    await tab.commands.revokeAsks();
    computer.move(GREENWICH);
    expect(tab.heard().slice(4)).toEqual([{ "Emulation.clearGeolocationOverride": {} }]);
    expect(computer.seen.stops).toBe(1);
  });

  it("answers no to a call still waiting on the service at Return control, which ends at once and ends the follow the service gives later", async () => {
    let give: (() => void) | undefined;
    const seen = { stops: 0 };
    const location: ComputerLocation = {
      follow: () =>
        new Promise((resolve) => {
          give = () =>
            resolve({
              position: GREENWICH,
              stop: async () => {
                seen.stops += 1;
              },
            });
        }),
    };
    const tab = page(location, () => true);

    tab.ask();
    await expect.poll(() => give).toBeDefined();
    let returned = false;
    void tab.commands.revokeAsks().then(() => {
      returned = true;
    });
    await expect.poll(() => returned).toBe(true);

    give?.();
    await expect.poll(tab.heard).toEqual(["1 false"]);
    expect(seen.stops).toBe(1);
  });

  it("leaves the page to the engine's own position where the service gives none, asking it once until the return", async () => {
    const computer = service(undefined);
    const tab = page(computer.location, () => true);

    tab.ask();
    tab.ask();
    await expect.poll(tab.heard).toEqual(["1 true", "2 true"]);
    expect(computer.seen.follows).toBe(1);

    await tab.commands.revokeAsks();
    tab.ask();
    await expect.poll(tab.heard).toEqual(["1 true", "2 true", "3 true"]);
    expect(computer.seen.follows).toBe(2);
  });
});
