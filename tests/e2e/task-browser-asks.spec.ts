import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { type ElectronApplication, expect, test } from "@playwright/test";
import type { TaskDetail } from "@shared/tasks";
import * as m from "../../src/shared/i18n/messages.generated";
import {
  ALLOW_ONCE_LABEL,
  askWords,
  NOT_NOW_LABEL,
  RETURN_CONTROL_LABEL,
  TAKE_CONTROL_LABEL,
  toldWords,
} from "../../src/shared/taskBrowser";
import { launchApp } from "./launch";
import { resizeWindow } from "./layout";
import { SPAWN_PROMPT_MARKER } from "./mockProvider";
import { promptInput } from "./prompt";
import { expandDock, expectRecordBody, pressRow, recordCard, taskFact } from "./rails";
import { TASK_BROWSER_TAKE_MARKER, taskBrowserJourneys } from "./scenarios/taskBrowserJourneys";
import {
  clickOnPage,
  closeSite,
  onPage,
  pageSays,
  stopTaskBrowsers,
  browserView as view,
} from "./taskBrowser";

/**
 * What a site asks for while the captain holds a task's browser
 * (docs/task-browser.md, "A site's asks"), on the built-in engine.
 * INF-4585's plan has a site's permission asks reach the captain as Allow
 * once or Not now, and a passkey request on the built-in engine end as not
 * allowed with the captain told ("Tell the site no passkey is available, so
 * it offers a password or a code, and tell me").
 *
 * A site that needs the location before it signs anyone in reads its
 * location permission first and asks only when the browser would ask
 * (docs/task-browser.md, "A site's asks"): the page reads "prompt", the
 * captain's Allow once shares the browser's position, a stand-in set
 * through the engine's own location override and never the computer's,
 * and Return control takes the permission back and stops a watch the
 * page started while the site held it, so the crewmate never drives a page
 * that follows the location.
 *
 * The promised result: Allow once lets the page's notifications through,
 * Not now ends its clipboard read as not allowed, its passkey request ends
 * at once with a line saying so while the page is told no quiet passkey
 * request is offered (INF-5199's plan), and Return control takes the
 * permission back. The data is one page this Mac serves on a loopback port; the
 * completion signal is the page's own answers and the view's rows; it needs
 * no Mac (the built-in engine runs on Linux too) and shares nothing but the
 * hermetic launcher's throwaway home. The crewmate is the take journey's
 * script, which waits on the page until the captain takes it.
 */

const PAGE = `<!doctype html><html><head><title>Video call</title>
<style>body{background:rgb(40,90,160);color:white;font:40px sans-serif;padding:24px}button{font:inherit;margin:6px}</style></head><body>
<h1>Video call</h1>
<p><button id="notify">Turn on notifications</button> <span id="notified">Notifications not asked</span></p>
<p><button id="paste">Paste from clipboard</button> <span id="pasted">Clipboard not asked</span></p>
<p><button id="passkey">Sign in with a passkey</button> <span id="passkeyAnswer">No passkey asked</span></p>
<p><button id="locate">Share my location</button> <span id="located">Location not asked</span></p>
<script>
const say = (id, words) => { document.getElementById(id).textContent = words; };
document.getElementById('notify').addEventListener('click', async () => {
  say('notified', 'Notifications: ' + await Notification.requestPermission());
});
document.getElementById('paste').addEventListener('click', () => {
  navigator.clipboard.readText().then(() => 'read', (e) => e.name).then((a) => say('pasted', 'Clipboard: ' + a));
});
document.getElementById('locate').addEventListener('click', async () => {
  const status = await navigator.permissions.query({ name: 'geolocation' });
  if (status.state === 'denied') { say('located', 'Location: blocked'); return; }
  navigator.geolocation.getCurrentPosition(
    (p) => say('located', 'Location: ' + p.coords.latitude + ',' + p.coords.longitude),
    (e) => say('located', 'Location error ' + e.code),
  );
});
document.getElementById('passkey').addEventListener('click', () => {
  navigator.credentials.get({ publicKey: { challenge: new Uint8Array(32) } })
    .then(() => 'a passkey', (e) => e.name).then((a) => say('passkeyAnswer', 'Passkey answer: ' + a));
});
</script></body></html>`;

test("a site's asks reach the captain as Allow once or Not now, and a passkey ends with a line saying so", async () => {
  test.setTimeout(180_000);
  const launched = await launchApp({ withMockProvider: true, scenarios: [taskBrowserJourneys] });
  const { page, app } = launched;
  const site = createServer((request, response) => {
    // The take journey's crewmate waits for words this page never says.
    if (request.url === "/ready") {
      response.end("no");
      return;
    }
    response.writeHead(200, { "content-type": "text/html; charset=utf-8" });
    response.end(PAGE);
  });
  await new Promise<void>((resolve) => site.listen(0, "127.0.0.1", resolve));
  const port = (site.address() as AddressInfo).port;
  const url = `http://127.0.0.1:${port}/`;
  const siteName = `127.0.0.1:${port}`;
  const title = `${TASK_BROWSER_TAKE_MARKER}${url} open`;
  const detail = async (): Promise<TaskDetail> =>
    page.evaluate(async (wanted) => {
      const row = (await window.infinitary.tasks.board()).tasks.find((t) => t.title === wanted);
      return (row ? await window.infinitary.tasks.detail(row.id) : null) as TaskDetail;
    }, title);
  try {
    await resizeWindow(app, page, { width: 1280, height: 900 });
    const task = await test.step("the captain takes a task's browser on the page", async () => {
      await promptInput(page).fill(`${SPAWN_PROMPT_MARKER} ${title}`);
      await promptInput(page).press("Enter");
      await expect
        .poll(async () => (await detail().catch(() => null))?.browser, { timeout: 60_000 })
        .toMatchObject({ state: "open" });
      const opened = await detail();
      await expandDock(page, "now");
      await pressRow(page, opened.key);
      await expectRecordBody(page);
      await taskFact(recordCard(page), "browser").locator("[data-browser-open]").click();
      await view(page, opened.id)
        .locator("[data-browser-chrome]")
        .getByRole("button", { name: TAKE_CONTROL_LABEL })
        .click();
      await expect(view(page, opened.id)).toHaveAttribute("data-browser-state", "captain", {
        timeout: 30_000,
      });
      return opened;
    });
    const shown = view(page, task.id);
    const ask = shown.locator("[data-browser-ask]");

    await test.step("Allow once lets the site's notifications through", async () => {
      await clickOnPage(app, page, task.id, url, "notify");
      await expect(ask).toHaveAttribute("data-browser-ask", "notifications");
      await expect(ask).toHaveAccessibleName(askWords({ kind: "notifications", site: siteName }));
      // The page's call waits on the captain.
      expect(await pageSays(app, url, "notified")).toBe("Notifications not asked");
      await ask.getByRole("button", { name: ALLOW_ONCE_LABEL }).click();
      await expect.poll(() => pageSays(app, url, "notified")).toBe("Notifications: granted");
      expect(await onPage(app, url, "Notification.permission")).toBe("granted");
      await expect(ask).toHaveCount(0);
    });

    // Chrome's pages are read through readings that set no stand-in position,
    // and a journey never reads the computer's own, so this step is the built-in engine's.
    if (process.env.INFINITARY_TASK_BROWSER_ENGINE !== "chrome") {
      await test.step("Allow once shares the location with a site that reads its permission first", async () => {
        expect(await onPage(app, url, LOCATION_STATE)).toBe("prompt");
        await standInPosition(app, url);
        await clickOnPage(app, page, task.id, url, "locate");
        await expect(ask).toHaveAttribute("data-browser-ask", "location");
        await expect(ask).toHaveAccessibleName(m.cardBrowserAskLocation({ site: siteName }));
        expect(await pageSays(app, url, "located")).toBe("Location not asked");
        await ask.getByRole("button", { name: ALLOW_ONCE_LABEL }).click();
        await expect.poll(() => pageSays(app, url, "located")).toBe(`Location: ${place(STAND_IN)}`);
        expect(await onPage(app, url, LOCATION_STATE)).toBe("granted");
        await expect(ask).toHaveCount(0);
        // The site holds the permission now, so its watch runs at once, with no row.
        await onPage(app, url, WATCH);
        await expect.poll(() => onPage(app, url, WATCHED)).toBe(place(STAND_IN));
        await expect(ask).toHaveCount(0);
      });
    }

    await test.step("Not now ends the site's clipboard read as not allowed", async () => {
      await clickOnPage(app, page, task.id, url, "paste");
      await expect(ask).toHaveAttribute("data-browser-ask", "clipboard");
      await ask.getByRole("button", { name: NOT_NOW_LABEL }).click();
      await expect.poll(() => pageSays(app, url, "pasted")).toBe("Clipboard: NotAllowedError");
      await expect(ask).toHaveCount(0);
    });

    await test.step("a passkey request ends at once, and the view says why", async () => {
      await clickOnPage(app, page, task.id, url, "passkey");
      await expect
        .poll(() => pageSays(app, url, "passkeyAnswer"))
        .toBe("Passkey answer: NotAllowedError");
      await expect(shown.locator("[data-browser-told]")).toHaveText(
        toldWords({ kind: "passkey", site: siteName, where: "engine" }),
      );
      await expect(ask).toHaveCount(0);
      // The quiet passkey request is not offered, so a site uses its passkey button.
      expect(await onPage(app, url, "PublicKeyCredential.isConditionalMediationAvailable()")).toBe(
        false,
      );
    });

    await test.step("Return control takes the permission back", async () => {
      await shown
        .locator("[data-browser-chrome]")
        .getByRole("button", { name: RETURN_CONTROL_LABEL })
        .click();
      await expect(shown).not.toHaveAttribute("data-browser-state", "captain");
      await expect.poll(() => onPage(app, url, "Notification.permission")).toBe("denied");
      await expect.poll(() => onPage(app, url, LOCATION_STATE)).toBe("prompt");
      await expect(shown.locator("[data-browser-told]")).toHaveCount(0);
    });

    if (process.env.INFINITARY_TASK_BROWSER_ENGINE !== "chrome") {
      await test.step("a watch the captain's yes started gets no position after Return control", async () => {
        // The stand-in moves while the crewmate drives: a watch still running gets
        // the moved position then. A new request the captain allows gets it too,
        // so once it has, the watch's positions are all it will ever hold.
        await standInPosition(app, url, MOVED);
        await shown
          .locator("[data-browser-chrome]")
          .getByRole("button", { name: TAKE_CONTROL_LABEL })
          .click();
        await expect(shown).toHaveAttribute("data-browser-state", "captain");
        await clickOnPage(app, page, task.id, url, "locate");
        await expect(ask).toHaveAttribute("data-browser-ask", "location");
        await ask.getByRole("button", { name: ALLOW_ONCE_LABEL }).click();
        await expect
          .poll(async () => ({
            located: await pageSays(app, url, "located"),
            watched: await onPage(app, url, WATCHED),
          }))
          .toEqual({ located: `Location: ${place(MOVED)}`, watched: place(STAND_IN) });
        await shown
          .locator("[data-browser-chrome]")
          .getByRole("button", { name: RETURN_CONTROL_LABEL })
          .click();
        await expect(shown).not.toHaveAttribute("data-browser-state", "captain");
        await expect.poll(() => onPage(app, url, LOCATION_STATE)).toBe("prompt");
      });
    }
  } finally {
    await stopTaskBrowsers(page);
    await closeSite(site);
    await launched.close();
  }
});

const LOCATION_STATE =
  "navigator.permissions.query({ name: 'geolocation' }).then((status) => status.state)";

/** The page's stand-in position: the Royal Observatory in Greenwich. */
const STAND_IN = { latitude: 51.4779, longitude: -0.0015 };

/** Where the stand-in moves after Return control: the Greenwich foot tunnel's south end. */
const MOVED = { latitude: 51.4855, longitude: -0.0099 };

/** A position as the page writes it. */
const place = (position: { latitude: number; longitude: number }): string =>
  `${position.latitude},${position.longitude}`;

/** The page starts a watch that keeps every position it gets, written as `place` writes it. */
const WATCH =
  "window.watched = []; navigator.geolocation.watchPosition((p) => watched.push(p.coords.latitude + ',' + p.coords.longitude)); 'watching'";
const WATCHED = "watched.join(' ')";

/**
 * Sets the stand-in position on the built-in engine's page, through the
 * DevTools protocol connection the host already holds on it, since a second
 * one cannot attach; the page then never reads the computer's location.
 */
async function standInPosition(
  app: ElectronApplication,
  siteUrl: string,
  position = STAND_IN,
): Promise<void> {
  const set = await app.evaluate(
    async ({ webContents }, wanted) => {
      const contents = webContents
        .getAllWebContents()
        .find((candidate) => candidate.getURL().startsWith(wanted.siteUrl));
      if (!contents?.debugger.isAttached()) return false;
      await contents.debugger.sendCommand("Emulation.setGeolocationOverride", {
        ...wanted.position,
        accuracy: 10,
      });
      return true;
    },
    { siteUrl, position },
  );
  if (!set) throw new Error(`No built-in engine page at ${siteUrl} to give a stand-in position`);
}
