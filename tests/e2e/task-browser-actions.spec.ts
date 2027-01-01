import { readFileSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { createRequire } from "node:module";
import { join, resolve } from "node:path";
import { expect, test } from "@playwright/test";
import type { CrewmateBrowser, TaskBrowsers } from "../../src/core/browser/taskBrowsers";
import { TASK_BROWSER_PAGE } from "../../src/shared/taskBrowser";
import { scratchDir } from "../helpers/scratchDirs";
import { launchApp } from "./launch";
import { closeSite, pageSays } from "./taskBrowser";

const SITE = `<!doctype html><title>Browser actions</title>
<style>body{font:20px sans-serif;padding:24px}button,input{font:inherit}#menu{display:none}#hover:hover+#menu{display:block}#source,#target{display:inline-block;padding:30px;border:2px solid;margin:20px}#pad{height:1800px}</style>
<h1>Browser actions</h1><button id="hover">Show menu</button><p id="menu">Menu opened</p>
<label>Name <input id="name"></label><label>City <input id="city"></label>
<button id="source">Drag item</button><button id="target">Drop here</button><p id="result">Not dropped</p>
<div id="pad"></div><button id="bottom">End of page</button>
<script>let down=false;source.onpointerdown=e=>{down=e.isTrusted};target.onpointerup=e=>{if(down&&e.isTrusted)result.textContent='Dropped with real input';down=false};if(location.search==='?native'){source.draggable=true;target.ondragover=e=>e.preventDefault();target.ondrop=e=>{e.preventDefault();if(e.isTrusted)result.textContent='Dropped with native drag'};}</script>`;

// biome-ignore lint/plugin/e2e-frame-door: a frame of the page's own site is this journey's subject, read by the crewmate's browser, never by the spec.
const FRAME = `<iframe id="inner" title="Same site" width="560" height="110" srcdoc="<style>body{margin:0;font:20px sans-serif}.row{position:relative;width:500px;height:70px;line-height:70px;border:1px solid;padding-left:16px;box-sizing:border-box;cursor:pointer}</style><div class='row' id='framed'>Framed fare row</div><script>framed.onclick=e=>{if(e.isTrusted)parent.document.getElementById('got').textContent='row framed'}</script>"></iframe>`;

/**
 * Rows the page makes clickable with a pointer cursor and no role, some with a
 * control, a link or a part that listens inside. A click on a ref says what the
 * page received: the row itself, never what lies inside it.
 */
const ROWS = `<!doctype html><title>Fare rows</title>
<style>body{font:20px sans-serif;margin:12px}.row{position:relative;width:500px;height:70px;line-height:70px;border:1px solid;margin:20px 0;padding-left:16px;box-sizing:border-box;cursor:pointer}.row button{position:absolute;left:50%;top:50%;transform:translate(-50%,-50%);font:inherit;cursor:pointer}</style>
<div class="row" id="plain">Plain fare row</div>
<div class="row" id="withbutton">Fare with button<button id="buy">Buy now</button></div>
<div class="row" id="card" style="height:90px;line-height:normal;padding:16px"><a href="#title" id="title">Open this card title</a><br>Second line of the card</div>
<div class="row" id="icon" aria-label="Close"><i style="display:inline-block;width:12px;height:12px"></i></div>
<span id="more" style="cursor:pointer;display:inline-block;margin:10px">Show more</span>
<div class="row" id="cell" tabindex="-1">Grid cell row</div>
<div class="row" id="starred"><span id="star">&#9733;</span> Starred fare row</div>
${FRAME}
<p id="got">Nothing clicked</p>
<script>for(const row of document.querySelectorAll('.row'))row.addEventListener('click',e=>{if(e.isTrusted)got.textContent=(e.target.closest('button,a,#star')?'control':'row')+' '+row.id});star.addEventListener('click',e=>{if(e.isTrusted)got.textContent='star part'});more.addEventListener('click',e=>{if(e.isTrusted)got.textContent='span more'});</script>`;

/**
 * A list that moves its item as drag libraries do: on the page's next frame,
 * forgetting a move no frame has drawn when the pointer lets go. It says how
 * many frames the page drew between the press and the release, and when the
 * browser has slowed the page to about a frame a second, as it slows a window
 * that is never shown on Linux and Windows. The browser counts only frames
 * that change the page towards that, so each one changes how a line looks.
 */
const slowList = (name: string, frame = "") => `<!doctype html><title>${name}</title>
<style>body{font:20px sans-serif;margin:12px}button{display:block;font:inherit;width:220px;height:40px;margin:0 0 50px;user-select:none}</style>
<button id="item">${name} item</button><button id="shelf">${name} shelf</button>
<p id="pace">Drawing at full pace</p><p id="put">Nothing moved</p>${frame}
<script>let frames=0,last=0,from=-1,over=false,next=0;
const draw=now=>{frames++;pace.style.opacity=frames%2?1:.9;if(last&&now-last>500)pace.textContent='${name} draws once a second';last=now;requestAnimationFrame(draw)};requestAnimationFrame(draw);
item.onmousedown=()=>{from=frames;over=false};
onmousemove=event=>{if(from<0)return;cancelAnimationFrame(next);next=requestAnimationFrame(()=>{over=document.elementFromPoint(event.clientX,event.clientY)===shelf})};
onmouseup=()=>{if(from<0)return;cancelAnimationFrame(next);put.textContent='${name} item '+(over?'on the shelf':'dropped')+' after '+(frames-from)+' frames';from=-1};</script>`;

// This journey exercises the real core delegate and Electron host inside the
// hermetic launcher, not a stand-in. The small bundle is test-only and gives
// the test no new production IPC or model tool.
test("guarded browser actions use real input and photograph one element", async ({
  browserName,
}, info) => {
  void browserName;
  test.setTimeout(120_000);
  const dir = scratchDir("infinitary-browser-actions-");
  const require = createRequire(import.meta.url);
  const fromVite = createRequire(require.resolve("vite"));
  const { build } = fromVite("esbuild") as { build: (options: unknown) => Promise<unknown> };
  const bundle = join(dir, "probe.cjs");
  await build({
    stdin: {
      contents: `export { TaskBrowsers } from './src/core/browser/taskBrowsers'; export { createTaskBrowserHost } from './src/main/host/taskBrowser';`,
      resolveDir: process.cwd(),
      loader: "ts",
    },
    bundle: true,
    platform: "node",
    format: "cjs",
    external: ["electron"],
    tsconfig: "tsconfig.node.json",
    outfile: bundle,
  });
  let port = 0;
  const server = createServer((req, res) => {
    if (req.url === "/frame-list") return res.end(slowList("Frame"));
    if (req.url === "/rows") return res.end(ROWS);
    if (req.url !== "/list") return res.end(SITE);
    res.end(
      slowList(
        "Page",
        // biome-ignore lint/plugin/e2e-frame-door: the site's own frame is this journey's subject, read by the crewmate's browser, never by the spec.
        `<iframe title="Another site" width="500" height="300" src="http://localhost:${port}/frame-list"></iframe>`,
      ),
    );
  });
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("no site address");
  port = address.port;
  const url = `http://127.0.0.1:${port}/`;
  const launched = await launchApp();
  const transcript: string[] = [];
  const evidence = process.env.FM_ACTION_EVIDENCE ?? info.outputPath("pictures");
  try {
    await launched.app.evaluate(
      async ({ app }, input) => {
        const { createRequire } = process.getBuiltinModule("node:module");
        const require = createRequire(`${app.getAppPath()}/package.json`);
        const { TaskBrowsers, createTaskBrowserHost } = require(input.bundle);
        (globalThis as typeof globalThis & { __actionProbe: TaskBrowsers }).__actionProbe =
          new TaskBrowsers({
            host: createTaskBrowserHost(),
            evidenceDir: () => input.evidence,
          });
      },
      { bundle, evidence: resolve(evidence) },
    );
    const call = async (method: keyof CrewmateBrowser, input: unknown = {}) => {
      const result = await launched.app.evaluate(
        async (_electron, args) => {
          const probe = (globalThis as typeof globalThis & { __actionProbe: TaskBrowsers })
            .__actionProbe;
          const driver = probe.forTask("actions");
          const invoke = driver[args.method] as (input: unknown) => Promise<{ text: string }>;
          return invoke(args.input);
        },
        { method, input },
      );
      transcript.push(`${method} ${JSON.stringify(input)}\n${result.text}`);
      return result as { text: string };
    };
    let outline = (await call("navigate", { url })).text;
    const ref = (name: string) => {
      const found = outline
        .split("\n")
        .find((line) => line.includes(`"${name}"`))
        ?.match(/\[(g\d+:e\d+)\]/)?.[1];
      if (!found) throw new Error(`No ref for ${name}: ${outline}`);
      return found;
    };
    await call("capture", { name: "actions-initial" });
    await call("act", { action: "hover", ref: ref("Show menu") });
    expect(await pageSays(launched.app, url, "menu")).toBe("Menu opened");
    outline = (await call("inspect")).text;
    expect(outline).toContain("Menu opened");
    await call("capture", { name: "hover-after" });
    await call("act", {
      action: "fill",
      fields: [
        { ref: ref("Name"), text: "Ada" },
        { ref: ref("City"), text: "Paris" },
      ],
    });
    expect(await pageSays(launched.app, url, "name", "value")).toBe("Ada");
    expect(await pageSays(launched.app, url, "city", "value")).toBe("Paris");
    await call("act", { action: "drag", ref: ref("Drag item"), to: ref("Drop here") });
    expect(await pageSays(launched.app, url, "result")).toBe("Dropped with real input");
    await call("capture", { name: "actions-after" });
    const picture = await call("capture", { name: "element-after", ref: ref("Drop here") });
    expect(picture.text).toContain("Saved");
    const png = readFileSync(join(evidence, "element-after.png"));
    // PNG dimensions demonstrate a crop, not the page-sized photograph.
    expect(png.readUInt32BE(16)).toBeGreaterThan(0);
    expect(png.readUInt32BE(16)).toBeLessThan(TASK_BROWSER_PAGE.width);
    const bottom = (await call("act", { action: "scroll", direction: "bottom" })).text;
    expect(bottom).toContain("End of page");
    expect(bottom).not.toContain('button "Show menu"');
    await call("capture", { name: "bottom-after" });
    const top = (await call("act", { action: "scroll", direction: "top" })).text;
    expect(top).toContain('button "Show menu"');
    expect(top).not.toContain('button "End of page"');
    await call("capture", { name: "top-after" });
    outline = (await call("navigate", { url: `${url}?native` })).text;
    await call("act", { action: "drag", ref: ref("Drag item"), to: ref("Drop here") });
    expect(await pageSays(launched.app, url, "result")).toBe("Dropped with native drag");
    const stale = ref("Name");
    outline = (await call("navigate", { url: `${url}?new-page` })).text;
    expect(
      (
        await call("act", {
          action: "fill",
          fields: [
            { ref: ref("City"), text: "Changed" },
            { ref: stale, text: "wrong" },
          ],
        })
      ).text,
    ).toContain("ref");
    expect(await pageSays(launched.app, url, "city", "value")).toBe("");

    // Intent, INF-17519: a drag never waits for a frame at each of its moves,
    // on the page and in a frame from another site, and the page still draws
    // where the drag went before the release. Another
    // desktop may draw a hidden page at full pace, with no slow page to wait for.
    if (process.platform === "linux") {
      await call("navigate", { url: `http://localhost:${port}/frame-list` });
      await call("navigate", { url: `${url}list` });
      for (const name of ["Page", "Frame"]) {
        await expect
          .poll(async () => {
            outline = (await call("inspect")).text;
            return outline;
          })
          .toContain(`${name} draws once a second`);
        const moved = await call("act", {
          action: "drag",
          ref: ref(`${name} item`),
          to: ref(`${name} shelf`),
        });
        outline = (await call("inspect")).text;
        const [, where, frames] =
          outline.match(new RegExp(`${name} item (on the shelf|dropped) after (\\d+) frames`)) ??
          [];
        expect(where, moved.text).toBe("on the shelf");
        // The drag sends twelve moves; the frames are the two it waits for
        // before the release and at most one the page was already due.
        expect(Number(frames), outline).toBeLessThanOrEqual(3);
      }
    }

    // Intent, comment on pull request 2171: a row the page makes clickable gets
    // a ref, a click on it reaches the row itself, and never the button in its middle.
    outline = (await call("navigate", { url: `${url}rows` })).text;
    const rowRef = (words: string) => {
      const line = outline.split("\n").find((one) => one.trim().startsWith(words));
      const found = line?.match(/\[(g\d+:e\d+)\]/)?.[1];
      if (!found) throw new Error(`No ref for ${words}: ${outline}`);
      return found;
    };
    await call("act", { action: "click", ref: rowRef('clickable "Plain fare row"') });
    expect(await pageSays(launched.app, `${url}rows`, "got")).toBe("row plain");
    await call("act", { action: "click", ref: rowRef("clickable [") });
    expect(await pageSays(launched.app, `${url}rows`, "got")).toBe("row withbutton");
    // The card's padding sits between its border and its words, and its title is a link:
    // the click lands on the card's second line, never on the link above it.
    const cardLines = outline.split("\n");
    const cardAt = cardLines.findIndex((one) => one.includes('link "Open this card title"'));
    const cardRef = cardLines
      .slice(0, cardAt)
      .reverse()
      .find((one) => one.trim().startsWith("clickable ["))
      ?.match(/\[(g\d+:e\d+)\]/)?.[1];
    if (!cardRef) throw new Error(`No ref for the card: ${outline}`);
    await call("act", { action: "click", ref: cardRef });
    expect(await pageSays(launched.app, `${url}rows`, "got")).toBe("row card");
    await call("act", { action: "click", ref: rowRef('clickable "Close"') });
    expect(await pageSays(launched.app, `${url}rows`, "got")).toBe("row icon");
    await call("act", { action: "click", ref: rowRef('clickable "Show more"') });
    expect(await pageSays(launched.app, `${url}rows`, "got")).toBe("span more");
    await call("act", { action: "click", ref: rowRef('clickable "Grid cell row"') });
    expect(await pageSays(launched.app, `${url}rows`, "got")).toBe("row cell");
    // A part the page makes clickable with a listener alone sits first in its row: the click passes it by.
    // Its star listens on its own, so the row reads as `clickable [ref]` with the star and words beneath.
    const starLines = outline.split("\n");
    const starAt = starLines.findIndex(
      (one) => one.includes("Starred fare row") || one.includes("\u2605"),
    );
    const starRef = starLines
      .slice(0, starAt)
      .reverse()
      .find((one) => one.trim().startsWith("clickable ["))
      ?.match(/\[(g\d+:e\d+)\]/)?.[1];
    if (!starRef) throw new Error(`No ref for the starred row: ${outline}`);
    await call("act", { action: "click", ref: starRef });
    expect(await pageSays(launched.app, `${url}rows`, "got")).toBe("row starred");
    await call("act", { action: "click", ref: rowRef('clickable "Framed fare row"') });
    expect(await pageSays(launched.app, `${url}rows`, "got")).toBe("row framed");
    await call("close");
  } finally {
    writeFileSync(info.outputPath("actions-transcript.txt"), transcript.join("\n\n"));
    if (process.env.FM_ACTION_EVIDENCE)
      writeFileSync(join(evidence, "after-transcript.txt"), transcript.join("\n\n"));
    await launched.app.evaluate(() =>
      (globalThis as typeof globalThis & { __actionProbe: TaskBrowsers }).__actionProbe.closeAll(),
    );
    await launched.close();
    await closeSite(server);
  }
});
