import { randomUUID } from "node:crypto";
import { join } from "node:path";
import type { BrowserCommandContext } from "vitest/node";
import type { ProtocolPage, ProtocolState } from "../../src/main/host/pageProtocol";
import { commandChromiumOptions } from "./browserChromiumTemp";
import type {
  GuardMediaCase,
  GuardMediaReading,
  GuardMediaReleaseCase,
  GuardMediaReleaseReading,
} from "./browserProvided";

/**
 * The task browser's page guard (`pickerGuard`, src/main/host/pageGuard.ts)
 * in a real Chromium page, installed as the host installs it, with the
 * host's own answer to each ask (`answerScript`, src/main/host/pageHold.ts):
 * no, as the core answers while the crewmate drives, or yes, as the
 * captain's Allow once is. Each case clicks a site's button, as the
 * crewmate's own click does, which asks for the camera, the microphone or
 * both as the case says: through the page's own function, one from a frame
 * on the page, one of a window the page opened, which has no guard of its
 * own, as in the built-in engine until the host reaches that window, or one
 * of the two older callback functions on Navigator. The
 * site holds the camera and microphone grants, as a site does
 * in Chrome's kept profile while another browser there holds the captain's
 * Allow once. The browser's camera and microphone are Chromium's stand-ins,
 * never the computer's. A reading gives the kinds of the tracks the page
 * got, or the error it met, and the kind of each ask the host heard.
 */
export async function pageGuardMedia(
  context: BrowserCommandContext,
  cases: GuardMediaCase[],
): Promise<GuardMediaReading[]> {
  const { pickerGuard } = await context.project.import<
    typeof import("../../src/main/host/pageGuard")
  >(join(context.project.config.root, "src/main/host/pageGuard.ts"));
  const { answerScript } = await context.project.import<
    typeof import("../../src/main/host/pageHold")
  >(join(context.project.config.root, "src/main/host/pageHold.ts"));
  const kind = context.page.context().browser()?.browserType();
  if (!kind) throw new Error("The test's page has no browser to launch another of its kind from");
  const browser = await kind.launch(
    commandChromiumOptions({
      headless: true,
      args: ["--use-fake-ui-for-media-stream", "--use-fake-device-for-media-stream"],
    }),
  );
  try {
    const own = await browser.newContext();
    await own.grantPermissions(["camera", "microphone"], { origin: SITE_ORIGIN });
    await own.route(`${SITE_ORIGIN}/**`, (route) =>
      route.fulfill({ contentType: "text/html; charset=utf-8", body: MEDIA_PAGE }),
    );
    const page = await own.newPage();
    const session = await own.newCDPSession(page);
    const binding = `b${randomUUID().replaceAll("-", "")}`;
    const answer = `a${randomUUID().replaceAll("-", "")}`;
    const key = randomUUID();
    let allow = false;
    let asked: string[] = [];
    session.on("Runtime.bindingCalled", (event) => {
      if (event.name !== binding) return;
      const [said, n, asking] = event.payload.split(" ");
      if (said !== "ask") return;
      asked.push(asking ?? "");
      void session
        .send("Runtime.evaluate", {
          expression: answerScript(answer, key, Number(n), allow),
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
    const readings: GuardMediaReading[] = [];
    for (const each of cases) {
      await page.goto(`${SITE_ORIGIN}/`);
      allow = each.who === "captain";
      asked = [];
      await page.evaluate((chosen) => {
        (globalThis as unknown as { mediaCase: GuardMediaCase }).mediaCase = chosen;
      }, each);
      await page.click("#ask");
      const got = await page.evaluate(
        () =>
          new Promise<{ tracks: string[]; error: string }>((resolve) => {
            const site = globalThis as unknown as {
              answered: Promise<{ tracks: string[]; error: string }>;
            };
            void site.answered.then(resolve);
            setTimeout(() => resolve({ tracks: [], error: "no answer" }), 2_000);
          }),
      );
      readings.push({ case: each, ...got, asked: [...asked] });
    }
    return readings;
  } finally {
    await browser.close();
  }
}

/**
 * Return control in a real Chromium page (docs/task-browser.md, "A site's
 * asks"): the task browser's page guard installed as the host installs it,
 * held as the captain's Take control holds it and released as Return
 * control releases it, through the host's own hold (`holdPage`,
 * src/main/host/pageHold.ts), with the captain's yes to every ask
 * (`answerScript`). Each case clicks a site's button, which asks for the
 * camera, the microphone or both through the page's own function, one from
 * a frame on the page, which the page may then remove, one of a window the
 * page opened, or one of the two older callback functions, and makes the
 * copies the case says of what it gets. A window the page opens has no
 * guard of its own, as in the built-in engine until the host reaches it,
 * and is closed once the case is read. A stream that opens
 * before the release is read as the page got it and again after the
 * release; for one that opens after the release, the host's answer and a
 * release reach the guard together, before the browser can open anything.
 * The site holds the camera and microphone grants, and the devices are
 * Chromium's stand-ins, never the computer's.
 */
export async function pageGuardMediaReleases(
  context: BrowserCommandContext,
  cases: GuardMediaReleaseCase[],
): Promise<GuardMediaReleaseReading[]> {
  const { pickerGuard } = await context.project.import<
    typeof import("../../src/main/host/pageGuard")
  >(join(context.project.config.root, "src/main/host/pageGuard.ts"));
  const { answerScript, holdPage, holdReady, holdScript, newHolding } =
    await context.project.import<typeof import("../../src/main/host/pageHold")>(
      join(context.project.config.root, "src/main/host/pageHold.ts"),
    );
  const kind = context.page.context().browser()?.browserType();
  if (!kind) throw new Error("The test's page has no browser to launch another of its kind from");
  const browser = await kind.launch(
    commandChromiumOptions({
      headless: true,
      args: ["--use-fake-ui-for-media-stream", "--use-fake-device-for-media-stream"],
    }),
  );
  try {
    const own = await browser.newContext();
    await own.grantPermissions(["camera", "microphone"], { origin: SITE_ORIGIN });
    await own.route(`${SITE_ORIGIN}/**`, (route) =>
      route.fulfill({ contentType: "text/html; charset=utf-8", body: RELEASE_PAGE }),
    );
    const page = await own.newPage();
    const session = await own.newCDPSession(page);
    const binding = `b${randomUUID().replaceAll("-", "")}`;
    const answer = `a${randomUUID().replaceAll("-", "")}`;
    // Only what the host's hold reads of a page and its protocol state.
    const holding = newHolding();
    const held = {
      sendTo: (method: string, params?: object) =>
        session.send(method as "Runtime.evaluate", params as never),
      alive: () => !page.isClosed(),
    } as unknown as ProtocolPage;
    const state = {
      holding,
      answerName: answer,
      frames: { sessions: () => [] },
    } as unknown as ProtocolState;
    let releaseFirst = false;
    session.on("Runtime.bindingCalled", (event) => {
      if (event.name !== binding) return;
      const [said, n] = event.payload.split(" ");
      if (said !== "ask") return;
      const yes = answerScript(answer, holding.key, Number(n), true);
      void session
        .send("Runtime.evaluate", {
          expression: releaseFirst ? `${yes}; ${holdScript(answer, holding.key, false)}` : yes,
          contextId: event.executionContextId,
        })
        .catch(() => undefined);
    });
    // Without its page domain on, this second session's scripts never run in a new document.
    await session.send("Page.enable");
    await session.send("Runtime.enable");
    await session.send("Runtime.addBinding", { name: binding });
    await session.send("Page.addScriptToEvaluateOnNewDocument", {
      source: pickerGuard(binding, answer, holding.key),
      runImmediately: true,
    });
    await holdReady(held, state, undefined);
    const readings: GuardMediaReleaseReading[] = [];
    for (const each of cases) {
      await page.goto(`${SITE_ORIGIN}/`);
      await holdPage(held, state, true);
      releaseFirst = each.opens === "after the release";
      await page.evaluate((chosen) => {
        (globalThis as unknown as { mediaCase: GuardMediaReleaseCase }).mediaCase = chosen;
      }, each);
      await page.click("#ask");
      // Every ask here is answered yes, so a request that never settles is a
      // stuck guard, which the test's own limit ends on the load clock.
      const got = await page.evaluate(
        () =>
          (globalThis as unknown as { answered: Promise<{ got: string[]; error: string }> })
            .answered,
      );
      await holdPage(held, state, false);
      const { after, heard } = await page.evaluate(() => {
        const site = globalThis as unknown as {
          held: () => string[];
          heard: string[];
          windows: Window[];
        };
        const read = { after: site.held(), heard: [...site.heard].sort() };
        for (const opened of site.windows) opened.close();
        return read;
      });
      readings.push({ case: each, ...got, after, heard });
    }
    return readings;
  } finally {
    await browser.close();
  }
}

const SITE_ORIGIN = "https://media.example";

/**
 * How a site asks for what the page's `mediaCase` says: its constraints,
 * written as the case's form says (plain when it names none), and the
 * function it calls, as the case's path says.
 */
const REQUESTS = `
  globalThis.windows = [];
  const opening = () => {
    const opened = open("");
    globalThis.windows.push(opened);
    return opened;
  };
  const WANTED = { camera: ["video"], microphone: ["audio"], both: ["audio", "video"] };
  const VALUES = {
    plain: () => true,
    "track constraints": (member) => (member === "video" ? { width: 320 } : { echoCancellation: false }),
    null: () => null,
    "document.all": () => document.all,
  };
  const constraintsOf = (chosen) => {
    const wanted = WANTED[chosen.wants];
    const last = wanted[wanted.length - 1];
    if (chosen.form === "proxy") {
      let reads = 0;
      return new Proxy({}, {
        get: (_, member) => (member === last ? reads++ > 0 : wanted.includes(member) || undefined),
      });
    }
    const made = {};
    for (const member of wanted) {
      if (chosen.form === "getter" && member === last) {
        let reads = 0;
        Object.defineProperty(made, member, { get: () => reads++ > 0, enumerable: true });
      } else {
        made[member] = (VALUES[chosen.form] || VALUES.plain)(member);
      }
    }
    return chosen.form === "inherited" ? Object.create(made) : made;
  };
  const called = (call, owner, constraints) =>
    new Promise((resolve, reject) => {
      try { call.call(owner, constraints, resolve, reject); } catch (error) { reject(error); }
    });
  const request = (chosen, constraints) => {
    switch (chosen.path) {
      case "own":
        return navigator.mediaDevices.getUserMedia(constraints);
      case "frame":
      case "removed frame": {
        const frame = document.createElement("iframe");
        document.body.appendChild(frame);
        globalThis.frame = frame;
        return frame.contentWindow.MediaDevices.prototype.getUserMedia.call(navigator.mediaDevices, constraints);
      }
      case "opened window":
        return opening().navigator.mediaDevices.getUserMedia(constraints);
      case "webkitGetUserMedia":
        return called(navigator.webkitGetUserMedia, navigator, constraints);
      case "navigator.getUserMedia":
        return called(navigator.getUserMedia, navigator, constraints);
    }
  };`;

/**
 * A site whose button asks for what the page's `mediaCase` says. `answered`
 * settles with the kinds of the stream's tracks, each stopped at once, or the
 * name of the error the request met, and every window the case opened is
 * closed.
 */
const MEDIA_PAGE = `<!doctype html>
<meta charset="utf-8">
<button id="ask" style="width: 200px; height: 80px">Start the camera</button>
<script>
${REQUESTS}
  document.getElementById("ask").addEventListener("click", () => {
    const chosen = globalThis.mediaCase;
    globalThis.answered = (async () => {
      try {
        const stream = await request(chosen, constraintsOf(chosen));
        const tracks = stream.getTracks();
        for (const track of tracks) track.stop();
        return { tracks: tracks.map((track) => track.kind).sort(), error: "" };
      } catch (error) {
        return { tracks: [], error: error && error.name ? error.name : String(error) };
      } finally {
        for (const opened of globalThis.windows) opened.close();
      }
    })();
  });
</script>`;

/**
 * A site whose button asks for what the page's `mediaCase` says and keeps
 * every track it gets, with the copies the case makes. `answered` settles
 * with each held track as `kind readyState` the moment the page got them,
 * or the name of the error the request met, and only then does the page
 * remove a `removed frame`; `held()` reads the tracks again, and `heard`
 * lists the kind of each track whose ended the page heard.
 */
const RELEASE_PAGE = `<!doctype html>
<meta charset="utf-8">
<button id="ask" style="width: 200px; height: 80px">Start the call</button>
<script>
${REQUESTS}
  globalThis.heard = [];
  globalThis.tracks = [];
  globalThis.held = () => globalThis.tracks.map((track) => track.kind + " " + track.readyState).sort();
  document.getElementById("ask").addEventListener("click", () => {
    const chosen = globalThis.mediaCase;
    globalThis.answered = (async () => {
      try {
        const stream = await request(chosen, constraintsOf(chosen));
        const opened = stream.getTracks();
        const from = chosen.copy.startsWith("window") ? opening() : globalThis;
        const copies =
          chosen.copy.endsWith("track clone") ? opened.map((track) => from.MediaStreamTrack.prototype.clone.call(track))
          : chosen.copy.endsWith("stream clone") ? from.MediaStream.prototype.clone.call(stream).getTracks()
          : [];
        globalThis.tracks = [...opened, ...copies];
        for (const track of globalThis.tracks) {
          track.addEventListener("ended", () => globalThis.heard.push(track.kind));
        }
        const got = globalThis.held();
        if (chosen.path === "removed frame") globalThis.frame.remove();
        return { got, error: "" };
      } catch (error) {
        return { got: [], error: error && error.name ? error.name : String(error) };
      }
    })();
  });
</script>`;
