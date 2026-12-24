import { randomUUID } from "node:crypto";
import { join } from "node:path";
import type { BrowserCommandContext } from "vitest/node";
import { commandChromiumOptions } from "./browserChromiumTemp";
import type {
  GuardLocationCase,
  GuardLocationQuery,
  GuardLocationReadings,
} from "./browserProvided";

/**
 * The task browser's page guard (`pickerGuard`, src/main/host/pageGuard.ts)
 * in a real Chromium page, installed as the host installs it, with the
 * host's own answer to each ask (`answerScript`, src/main/host/pageHold.ts):
 * no, as the core answers while the crewmate drives, or yes, as the
 * captain's Allow once is. Each case clicks a site's button, as the
 * crewmate's own click does, which asks for the location as the case says:
 * through the page's own `getCurrentPosition` or `watchPosition`, the first
 * taken from a frame on the page, or a watch the page clears at once. The
 * site holds the location grant, as a site does in Chrome's kept profile
 * while another browser there holds the captain's Allow once, and the
 * browser's position is the stand-in `STAND_IN`, never the computer's.
 * A reading gives what the call got - the stand-in's coordinates, an
 * error's code, or nothing - and the kind of each ask the host heard.
 * A released case holds the guard first, as the host does at Take control,
 * and releases it as Return control does (`holdScript`): with the yes for a
 * position, or once a watch's first position came, after which the
 * stand-in moves, so the reading adds how many positions came after the
 * release.
 *
 * Then, with the engine's own location permission set to each of `queries`
 * by the DevTools protocol, as Chrome's engine sets it for a task's
 * browser, the page reads that permission through `permissions.query`.
 */
export async function pageGuardLocation(
  context: BrowserCommandContext,
  cases: GuardLocationCase[],
  queries: GuardLocationQuery[],
): Promise<GuardLocationReadings> {
  const { pickerGuard } = await context.project.import<
    typeof import("../../src/main/host/pageGuard")
  >(join(context.project.config.root, "src/main/host/pageGuard.ts"));
  const { answerScript, holdScript } = await context.project.import<
    typeof import("../../src/main/host/pageHold")
  >(join(context.project.config.root, "src/main/host/pageHold.ts"));
  const kind = context.page.context().browser()?.browserType();
  if (!kind) throw new Error("The test's page has no browser to launch another of its kind from");
  const browser = await kind.launch(commandChromiumOptions({ headless: true }));
  try {
    const own = await browser.newContext({ geolocation: STAND_IN });
    await own.grantPermissions(["geolocation"], { origin: SITE_ORIGIN });
    await own.route(`${SITE_ORIGIN}/**`, (route) =>
      route.fulfill({ contentType: "text/html; charset=utf-8", body: LOCATION_PAGE }),
    );
    const page = await own.newPage();
    const session = await own.newCDPSession(page);
    const binding = `b${randomUUID().replaceAll("-", "")}`;
    const answer = `a${randomUUID().replaceAll("-", "")}`;
    const key = randomUUID();
    let allow = false;
    let releaseWithAnswer = false;
    let asked: string[] = [];
    session.on("Runtime.bindingCalled", (event) => {
      if (event.name !== binding) return;
      const [said, n, asking] = event.payload.split(" ");
      if (said !== "ask") return;
      asked.push(asking ?? "");
      void session
        .send("Runtime.evaluate", {
          expression:
            answerScript(answer, key, Number(n), allow) +
            (releaseWithAnswer ? holdScript(answer, key, false) : ""),
          contextId: event.executionContextId,
        })
        .catch(() => undefined);
    });
    // Without its page domain on, this second session's scripts never run in a new document.
    await session.send("Page.enable");
    await session.send("Runtime.enable");
    await session.send("Runtime.addBinding", { name: binding });
    await session.send("Page.addScriptToEvaluateOnNewDocument", {
      source: pickerGuard(binding, answer, key),
      runImmediately: true,
    });
    const readings: GuardLocationReadings = { calls: [], queries: [] };
    for (const each of cases) {
      await own.setGeolocation(STAND_IN);
      await page.goto(`${SITE_ORIGIN}/`);
      allow = each.who === "captain";
      releaseWithAnswer = each.call === "released position";
      asked = [];
      await page.evaluate((chosen) => {
        (globalThis as unknown as { locationCase: GuardLocationCase }).locationCase = chosen;
      }, each);
      if (RELEASED.includes(each.call)) await page.evaluate(holdScript(answer, key, true));
      await page.click("#ask");
      let got = await page.evaluate(
        () =>
          new Promise<string>((resolve) => {
            void (globalThis as unknown as { answered: Promise<string> }).answered.then(resolve);
            setTimeout(() => resolve("no answer"), 4_000);
          }),
      );
      if (each.call === "released watch") {
        await page.evaluate(holdScript(answer, key, false));
        await own.setGeolocation(MOVED);
        await page.waitForTimeout(1_500);
        const more = await page.evaluate(
          () => (globalThis as unknown as { positions: string[] }).positions.length - 1,
        );
        got = `${got} then ${more} more`;
      }
      readings.calls.push({ case: each, got, asked: [...asked] });
    }
    // The engine's permission is set where Chrome's engine sets it: on the browser, for the page's context.
    const { targetInfo } = await session.send("Target.getTargetInfo");
    const browserSession = await browser.newBrowserCDPSession();
    for (const engine of queries) {
      await browserSession.send("Browser.setPermission", {
        permission: { name: "geolocation" },
        setting: engine,
        origin: SITE_ORIGIN,
        ...(targetInfo.browserContextId ? { browserContextId: targetInfo.browserContextId } : {}),
      });
      await page.goto(`${SITE_ORIGIN}/`);
      const read = await page.evaluate(async () => {
        const status = await navigator.permissions.query({ name: "geolocation" });
        return status.state;
      });
      readings.queries.push({ engine, read });
    }
    return readings;
  } finally {
    await browser.close();
  }
}

const SITE_ORIGIN = "https://location.example";

/** The browser's stand-in position: the Royal Observatory in Greenwich. */
const STAND_IN = { latitude: 51.4779, longitude: -0.0015 };

/** Where the stand-in moves once a released watch's hold went: the Greenwich foot tunnel's south end. */
const MOVED = { latitude: 51.4855, longitude: -0.0099 };

/** The calls whose case holds the guard before its click and releases it during. */
const RELEASED: readonly GuardLocationCase["call"][] = ["released position", "released watch"];

/**
 * A site whose button asks for the location as the page's `locationCase`
 * says. `answered` settles with the coordinates the page got, as
 * "latitude,longitude", "error " and the error's code, or "nothing" when
 * no callback came within a second; a released watch keeps every position
 * it gets in `positions`.
 */
const LOCATION_PAGE = `<!doctype html>
<meta charset="utf-8">
<button id="ask" style="width: 200px; height: 80px">Share my location</button>
<script>
  document.getElementById("ask").addEventListener("click", () => {
    const chosen = globalThis.locationCase;
    globalThis.answered = new Promise((resolve) => {
      let id;
      const success = (position) => {
        if (chosen.call === "watchPosition") navigator.geolocation.clearWatch(id);
        resolve(position.coords.latitude + "," + position.coords.longitude);
      };
      const failure = (error) => resolve("error " + error.code);
      switch (chosen.call) {
        case "getCurrentPosition":
          navigator.geolocation.getCurrentPosition(success, failure);
          return;
        case "frame": {
          const frame = document.createElement("iframe");
          document.body.appendChild(frame);
          frame.contentWindow.Geolocation.prototype.getCurrentPosition.call(navigator.geolocation, success, failure);
          return;
        }
        case "watchPosition":
          id = navigator.geolocation.watchPosition(success, failure);
          return;
        case "cleared watch":
          id = navigator.geolocation.watchPosition(success, failure);
          navigator.geolocation.clearWatch(id);
          setTimeout(() => resolve("nothing"), 1_000);
          return;
        case "released position":
          navigator.geolocation.getCurrentPosition(success, failure);
          setTimeout(() => resolve("nothing"), 1_000);
          return;
        case "released watch":
          globalThis.positions = [];
          navigator.geolocation.watchPosition((position) => {
            globalThis.positions.push(position.coords.latitude + "," + position.coords.longitude);
            resolve(globalThis.positions[0]);
          }, failure);
          return;
      }
    });
  });
</script>`;
