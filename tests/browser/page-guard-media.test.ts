import { expect, test } from "vitest";
import { commands } from "vitest/browser";
import type {
  GuardMediaCase,
  GuardMediaReading,
  GuardMediaReleaseCase,
  GuardMediaReleaseReading,
} from "../helpers/browserProvided";

/**
 * A site reaches the camera or microphone only through the host's ask
 * (docs/task-browser.md, "A site's asks"): while the crewmate drives, the
 * core answers every ask no, so the page never gets a track. The ask is the
 * guard's own because in Chrome's kept profile a site's camera and
 * microphone grants reach every browser of the profile once the captain
 * allowed them in one of them.
 *
 * The rule, checked across every combination below in a real Chromium page
 * through `pageGuardMedia` (tests/helpers/pageGuardMedia.ts): a page gets a
 * camera or microphone track only after the host answered yes to an ask
 * naming it, whichever function it calls and however it writes its
 * constraints. A request written the same on every read asks once, for what
 * it wants, and gets exactly that after a yes and NotAllowedError after a no;
 * one that answers the guard and the browser differently asks at most once
 * and never gets a track the ask did not name.
 */

const WANTS: GuardMediaCase["wants"][] = ["camera", "microphone", "both"];
const FORMS: GuardMediaCase["form"][] = [
  "plain",
  "track constraints",
  "null",
  "document.all",
  "inherited",
  "getter",
  "proxy",
];
const PATHS: GuardMediaCase["path"][] = [
  "own",
  "frame",
  "opened window",
  "webkitGetUserMedia",
  "navigator.getUserMedia",
];
const SHIFTING: GuardMediaCase["form"][] = ["getter", "proxy"];

// The host's ask kinds (`HostAskKind`) and the track kinds each lets through.
const ASK_OF: Record<GuardMediaCase["wants"], string> = {
  camera: "camera",
  microphone: "microphone",
  both: "camera-microphone",
};
const TRACKS_OF: Record<string, string[]> = {
  camera: ["video"],
  microphone: ["audio"],
  "camera-microphone": ["audio", "video"],
};

function everyCase(): GuardMediaCase[] {
  const cases: GuardMediaCase[] = [];
  for (const who of ["crewmate", "captain"] as const)
    for (const wants of WANTS)
      for (const form of FORMS) for (const path of PATHS) cases.push({ who, wants, form, path });
  return cases;
}

const named = (reading: GuardMediaReading): string =>
  `${reading.case.who}, ${reading.case.wants} written ${reading.case.form} through ${reading.case.path}: ` +
  `got ${JSON.stringify(reading.tracks)} ${reading.error} after asks ${JSON.stringify(reading.asked)}`;

function keepsTheRule(reading: GuardMediaReading): boolean {
  const { who, wants, form } = reading.case;
  const allowed = who === "captain" ? reading.asked.flatMap((kind) => TRACKS_OF[kind] ?? []) : [];
  if (!reading.tracks.every((track) => allowed.includes(track))) return false;
  if (SHIFTING.includes(form)) return reading.asked.length <= 1;
  if (reading.asked.length !== 1 || reading.asked[0] !== ASK_OF[wants]) return false;
  return who === "captain"
    ? reading.error === "" && reading.tracks.join("+") === TRACKS_OF[ASK_OF[wants]]?.join("+")
    : reading.error === "NotAllowedError";
}

// Its own browser and 210 page loads.
test("a page gets the camera or microphone only when the host answers its ask yes", async () => {
  const readings = await commands.pageGuardMedia(everyCase());
  expect(readings).toHaveLength(210);
  expect(readings.filter((reading) => !keepsTheRule(reading)).map(named)).toEqual([]);
}, 120_000);

/**
 * Return control takes back every permission the captain allowed, "so the
 * crewmate never drives a page with the camera on" (docs/task-browser.md,
 * "A site's asks"). The engine reads its camera and microphone permission
 * only as a request starts, so the guard ends what the captain's yes opened.
 *
 * The rule, checked across every combination below in a real Chromium page
 * through `pageGuardMediaReleases` (tests/helpers/pageGuardMedia.ts): every
 * track the page holds after the captain's yes, each one it opened and each
 * copy it made, in its own document or a window it opened, reads live until
 * the host releases the hold, or the frame whose function opened it goes,
 * and ended after it, and the page hears each one end, as a browser tells a
 * page whose capture it ended; a stream that opens only after a release is
 * ended as the page gets it.
 */

const RELEASE_PATHS: GuardMediaReleaseCase["path"][] = [...PATHS, "removed frame"];
const COPIES: GuardMediaReleaseCase["copy"][] = [
  "none",
  "track clone",
  "stream clone",
  "window track clone",
  "window stream clone",
];
const OPENS: GuardMediaReleaseCase["opens"][] = ["before the release", "after the release"];

function everyRelease(): GuardMediaReleaseCase[] {
  const cases: GuardMediaReleaseCase[] = [];
  for (const wants of WANTS)
    for (const path of RELEASE_PATHS)
      for (const copy of COPIES)
        for (const opens of OPENS) cases.push({ wants, path, copy, opens });
  return cases;
}

/** Each track the case's page holds, as `kind readyState`: its stream's, then as many copies. */
function heldTracks(chosen: GuardMediaReleaseCase, readyState: "live" | "ended"): string[] {
  const kinds = TRACKS_OF[ASK_OF[chosen.wants]] ?? [];
  const held = chosen.copy === "none" ? kinds : [...kinds, ...kinds];
  return held.map((kind) => `${kind} ${readyState}`).sort();
}

const namedRelease = (reading: GuardMediaReleaseReading): string =>
  `${reading.case.wants} through ${reading.case.path}, copies ${reading.case.copy}, opening ${reading.case.opens}: ` +
  `got ${JSON.stringify(reading.got)} ${reading.error}, after ${JSON.stringify(reading.after)}, ` +
  `heard ${JSON.stringify(reading.heard)}`;

function endsAtRelease(reading: GuardMediaReleaseReading): boolean {
  const chosen = reading.case;
  const same = (read: string[], wanted: string[]): boolean => read.join("+") === wanted.join("+");
  const ended = heldTracks(chosen, "ended");
  if (reading.error !== "" || !same(reading.after, ended)) return false;
  if (chosen.opens === "after the release") return same(reading.got, ended);
  const heard = ended.map((track) => track.split(" ")[0] ?? "");
  return same(reading.got, heldTracks(chosen, "live")) && same(reading.heard, heard);
}

// Its own browser and 180 page loads.
test("Return control ends every camera and microphone track the captain's yes opened, and each copy", async () => {
  const readings = await commands.pageGuardMediaReleases(everyRelease());
  expect(readings).toHaveLength(180);
  expect(readings.filter((reading) => !endsAtRelease(reading)).map(namedRelease)).toEqual([]);
}, 70_000);
