import { expect, test } from "vitest";
import { commands } from "vitest/browser";
import type { GuardLocationCase } from "../helpers/browserProvided";

/**
 * A site reaches the computer's location only through the host's ask
 * (docs/task-browser.md, "A site's asks"), as a broker's sign-in page that
 * needs the location before it signs anyone in asks for it. While the
 * crewmate drives, the core answers every ask no, so the page gets the
 * error a person's no gives (code 1, PERMISSION_DENIED) even where the site
 * holds the location grant, as it may in Chrome's kept profile; after the
 * captain's Allow once it gets the browser's position. A watch the page
 * clears before the answer never starts. Return control takes every
 * permission back, so the crewmate never drives a page that shares the
 * location: a position that arrives after it never reaches the page, and a
 * watch the captain allowed gets no position after it.
 *
 * A site that reads the permission before it asks reads "prompt" where the
 * engine's own standing refusal says "denied", so it goes on to ask rather
 * than tell the person the browser blocked the location.
 *
 * Checked in a real Chromium page through `pageGuardLocation`
 * (tests/helpers/pageGuardLocation.ts), whose stand-in position is the
 * Royal Observatory in Greenwich.
 */

const CALLS: GuardLocationCase["call"][] = [
  "getCurrentPosition",
  "frame",
  "watchPosition",
  "cleared watch",
];

const STAND_IN = "51.4779,-0.0015";
const PERMISSION_DENIED = "error 1";

// Its own browser and 11 page loads.
test("a page gets the location only when the host answers its ask yes", async () => {
  const cases = (["crewmate", "captain"] as const).flatMap((who) =>
    CALLS.map((call) => ({ who, call })),
  );
  const { calls, queries } = await commands.pageGuardLocation(cases, [
    "denied",
    "prompt",
    "granted",
  ]);
  expect(calls).toEqual([
    {
      case: { who: "crewmate", call: "getCurrentPosition" },
      got: PERMISSION_DENIED,
      asked: ["location"],
    },
    { case: { who: "crewmate", call: "frame" }, got: PERMISSION_DENIED, asked: ["location"] },
    {
      case: { who: "crewmate", call: "watchPosition" },
      got: PERMISSION_DENIED,
      asked: ["location"],
    },
    { case: { who: "crewmate", call: "cleared watch" }, got: "nothing", asked: ["location"] },
    { case: { who: "captain", call: "getCurrentPosition" }, got: STAND_IN, asked: ["location"] },
    { case: { who: "captain", call: "frame" }, got: STAND_IN, asked: ["location"] },
    { case: { who: "captain", call: "watchPosition" }, got: STAND_IN, asked: ["location"] },
    { case: { who: "captain", call: "cleared watch" }, got: "nothing", asked: ["location"] },
  ]);
  expect(queries).toEqual([
    { engine: "denied", read: "prompt" },
    { engine: "prompt", read: "prompt" },
    { engine: "granted", read: "granted" },
  ]);
});

// Its own browser and 2 page loads.
test("Return control ends what the captain's yes let a page's location calls do", async () => {
  const { calls } = await commands.pageGuardLocation(
    [
      { who: "captain", call: "released position" },
      { who: "captain", call: "released watch" },
    ],
    [],
  );
  expect(calls).toEqual([
    { case: { who: "captain", call: "released position" }, got: "nothing", asked: ["location"] },
    {
      case: { who: "captain", call: "released watch" },
      got: `${STAND_IN} then 0 more`,
      asked: ["location"],
    },
  ]);
});
