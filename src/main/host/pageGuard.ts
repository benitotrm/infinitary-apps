import { BROWSER_SCHEMES } from "@core/browser/destinations";

/**
 * What a page may not open on the Mac (docs/task-browser.md, "A page that
 * asks for a file"): printing and the color picker each put a window of
 * the Mac's on the desktop, and printing holds the whole app until it is
 * answered. What needs a yes is asked of the host first (docs/task-browser.md,
 * "A site's asks"): a passkey, the camera or microphone, notifications and
 * the clipboard's words, and whether the device has a passkey of its own. A
 * yes lets the page's own call run, the permission granted first; a no ends
 * it as not allowed, as a browser with no passkey or a refused permission
 * answers, and the site offers its other ways. A request that waits quietly
 * for a passkey to be picked (`mediation: "conditional"`) is left to wait,
 * and the page is told the browser offers no such request, so a site asks
 * through its own passkey button instead.
 * A document's own move to an address only another app could open - a
 * link, a script's move, a refresh tag, a form sent there or a frame a
 * script points there - is cancelled before the browser hands it on, and
 * told to the host (docs/task-browser.md, "Where a page may go"). A form is
 * stopped as it is sent, since Chrome acts on a form's move before the
 * page's navigate event.
 * The clipboard is written only while the captain holds the browser
 * (docs/task-browser.md, "Copy"): until the host says so (`holdScript` in
 * pageHold.ts), a page's copy and cut commands and its clipboard writes are
 * refused, and each release of that hold, at Return control, ends every
 * camera and microphone track a yes opened, as the document's leaving does.
 * This runs in every document, a frame's too, before the page's own script,
 * tells the host through a binding whose name it removes at once, and hears
 * the host through a function a page can find but not use without `hostKey`.
 */
export function pickerGuard(binding: string, answerName: string, hostKey: string): string {
  return `(() => {
  const tell = globalThis[${JSON.stringify(binding)}];
  delete globalThis[${JSON.stringify(binding)}];
  const say = (kind) => { try { tell(kind); return true; } catch { return false; } };
  // Read before the page's own script can replace them: the guards below run
  // while that script runs, and call only what the browser gave.
  const apply = Reflect.apply;
  const define = Object.defineProperty;
  const inherit = Object.create;
  const lower = String.prototype.toLowerCase;
  const reject = Promise.reject;
  const Pending = Promise;
  const then = Promise.prototype.then;
  // With no prototype, so a page's own Map or Object methods never see a waiting answer.
  const answers = Object.create(null);
  let asked = 0;
  const hostKey = ${JSON.stringify(hostKey)};
  let held = false;
  // Each release of the hold (Return control) is counted and ends what a yes
  // let run, set where the camera and microphone are guarded.
  let releases = 0;
  let released = () => {};
  define(globalThis, ${JSON.stringify(answerName)}, {
    value: (n, allow, key) => {
      if (key !== hostKey) return;
      if (n === "hold") {
        held = allow === true;
        if (!held) { releases++; released(); }
        return;
      }
      const answer = answers[n]; delete answers[n]; if (answer) answer(allow === true);
    },
  });
  // Only the host's answer settles an ask. Nothing here resolves with an
  // object, whose \`then\` a page could set on Object.prototype to answer.
  const answeredBy = (kind, run) => new Pending((resolve, fail) => {
    const n = ++asked;
    const answered = (allow) => { try { resolve(run(n, allow)); } catch (error) { fail(error); } };
    answers[n] = answered;
    if (!say("ask " + n + " " + kind + " " + location.origin)) { delete answers[n]; answered(false); }
  });
  const done = (n) => say("done " + n);
  const refused = () => new DOMException("The request is not allowed by the user agent or the platform in the current context.", "NotAllowedError");
  // The descriptor has no prototype, so a page's Object.prototype.get never makes it invalid.
  const replace = (owner, name, make) => {
    const own = owner && owner[name];
    if (typeof own !== "function") return;
    define(owner, name, { __proto__: null, value: make(own), writable: true, configurable: true });
  };
  const asking = (kind, own, self, args) => answeredBy(kind, (n, allow) => {
    done(n);
    if (!allow) throw refused();
    return apply(own, self, args);
  });
  // These run again whenever the page opens a window, while its script runs,
  // so they loop by index rather than through the page's array iterator.
  const each = (names, guard) => { for (let i = 0; i < names.length; i++) guard(names[i]); };
  // The browser reads a camera or microphone request's audio and video once
  // each and nothing else, as WebIDL converts them: absent asks for nothing,
  // any object asks for that track (null and document.all included, though
  // they read as false), and anything else counts as true or false. So the
  // guard reads each once, asks about what it read, and gives the browser a
  // copy holding exactly that: a getter that answers differently on a second
  // read never reaches the browser.
  const isObject = (value) =>
    (typeof value === "object" && value !== null) || typeof value === "function" ||
    (typeof value === "undefined" && value !== undefined);
  const track = (value) => (value === undefined ? false : isObject(value) ? value : value === null || !!value);
  const mediaAsked = (constraints) => {
    // Without an object the browser reads nothing and refuses the call itself.
    if (!isObject(constraints)) return { __proto__: null, kind: "", given: constraints };
    const audio = track(constraints.audio), video = track(constraints.video);
    const kind = video !== false && audio !== false ? "camera-microphone" : video !== false ? "camera" : audio !== false ? "microphone" : "";
    return { __proto__: null, kind, given: { __proto__: null, audio, video } };
  };
  // Return control takes every permission back, but the engine reads its
  // camera and microphone permission only as a request starts, so a track
  // the captain's yes opened would stay on while the crewmate drives
  // (docs/task-browser.md, "A site's asks"). The guard keeps each such track,
  // and each copy the page makes of one, and at the release stops them and
  // fires each one's ended, as a browser does when it ends a capture itself.
  // A stream whose yes came before a release but that opens after it ends at
  // once. Every track is stopped before the page hears of any, so no handler
  // of the page's runs while one still captures.
  const Tracks = globalThis.MediaStreamTrack && MediaStreamTrack.prototype;
  const tracksOf = globalThis.MediaStream && MediaStream.prototype.getTracks;
  const stopTrack = Tracks && Tracks.stop;
  const readyState = Tracks && (Object.getOwnPropertyDescriptor(Tracks, "readyState") || {}).get;
  const dispatch = EventTarget.prototype.dispatchEvent, listen = EventTarget.prototype.addEventListener;
  const Plain = Event;
  const add = Set.prototype.add, visit = Set.prototype.forEach, empty = Set.prototype.clear;
  const hasOwn = Object.prototype.hasOwnProperty;
  const opened = new Set();
  // A kept track carries a mark every guard of the page reads: a stream asked
  // for through a frame's function can belong to the page's own document,
  // whose guard then keeps a copy made of one of its tracks.
  const mark = Symbol.for(${JSON.stringify(answerName)} + " opened");
  const keepTrack = (track) => {
    apply(add, opened, [track]);
    define(track, mark, { __proto__: null, value: true });
  };
  const kept = (track) => apply(hasOwn, track, [mark]);
  const endTracks = (visitEach) => {
    const stopped = inherit(null);
    let count = 0;
    visitEach((track) => {
      if (apply(readyState, track, []) === "ended") return;
      apply(stopTrack, track, []);
      stopped[count++] = track;
    });
    return () => { for (let i = 0; i < count; i++) apply(dispatch, stopped[i], [new Plain("ended")]); };
  };
  const keep = (stream, at) => {
    const tracks = apply(tracksOf, stream, []);
    if (at === releases) {
      for (let i = 0; i < tracks.length; i++) keepTrack(tracks[i]);
      return;
    }
    endTracks((end) => { for (let i = 0; i < tracks.length; i++) end(tracks[i]); })();
  };
  released = () => {
    const tell = endTracks((end) => apply(visit, opened, [end]));
    apply(empty, opened, []);
    tell();
  };
  // A document that goes away - a frame removed or reloaded, a page left -
  // takes this guard and what it keeps with it, though a kept track can
  // belong to a document that stays: a frame's function called on the
  // page's own mediaDevices opens the page's tracks, which no release
  // reaches once the frame is gone. So leaving ends them as a release does.
  apply(listen, globalThis, ["pagehide", () => { releases++; released(); }, true]);
  const guardMedia = (realm) => {
    replace(realm.MediaStreamTrack && realm.MediaStreamTrack.prototype, "clone", (own) =>
      function clone() {
        const made = apply(own, this, arguments);
        if (kept(this)) keepTrack(made);
        return made;
      });
    // Chromium clones a stream's tracks in the order getTracks lists them.
    replace(realm.MediaStream && realm.MediaStream.prototype, "clone", (own) =>
      function clone() {
        const made = apply(own, this, arguments);
        const from = apply(tracksOf, this, []), to = apply(tracksOf, made, []);
        for (let i = 0; i < from.length && i < to.length; i++) {
          if (kept(from[i])) keepTrack(to[i]);
        }
        return made;
      });
    replace(realm.MediaDevices && realm.MediaDevices.prototype, "getUserMedia", (own) =>
      function getUserMedia(constraints) {
        const { kind, given } = mediaAsked(constraints);
        if (!kind) return apply(own, this, [given]);
        const self = this;
        return answeredBy(kind, (n, allow) => {
          done(n);
          if (!allow) throw refused();
          const at = releases;
          const call = apply(own, self, [given]);
          apply(then, call, [(stream) => keep(stream, at), () => {}]);
          return call;
        });
      });
    // The two older callback calls Chromium still has on Navigator reach the
    // same devices.
    each(["getUserMedia", "webkitGetUserMedia"], (name) =>
      replace(realm.Navigator && realm.Navigator.prototype, name, (own) =>
        ({ [name](constraints, success, failure) {
          const { kind, given } = mediaAsked(constraints);
          if (!kind) return apply(own, this, [given, success, failure]);
          const self = this;
          answeredBy(kind, (n, allow) => {
            done(n);
            if (allow) {
              const at = releases;
              const opens = typeof success === "function"
                ? function (stream) { keep(stream, at); return apply(success, this, arguments); }
                : success;
              return apply(own, self, [given, opens, failure]);
            }
            if (typeof failure === "function") apply(failure, undefined, [refused()]);
          });
        } })[name]));
  };
  guardMedia(globalThis);
  // The browser reads each member of a passkey request once, as WebIDL
  // converts it. So the guard reads mediation and publicKey once each,
  // decides on what it read, and gives the browser a request whose two are
  // fixed to that, its other members read through to the page's own: a
  // getter or proxy that answers differently on a second read never reaches
  // the browser unasked. A publicKey asks for a passkey when it is an object,
  // as the browser converts it, document.all included; anything else the
  // browser refuses before any prompt. The quiet request (mediation
  // "conditional") is left to wait as the page made it.
  const passkeyAsked = (options) => {
    if (!isObject(options)) return { __proto__: null, passkey: false, given: options };
    const read = options.mediation;
    const mediation = read === undefined ? undefined : \`\${read}\`;
    const publicKey = options.publicKey;
    const given = inherit(options, {
      __proto__: null,
      mediation: { __proto__: null, value: mediation },
      publicKey: { __proto__: null, value: publicKey },
    });
    return { __proto__: null, passkey: isObject(publicKey) && mediation !== "conditional", given };
  };
  const guardPasskeys = (realm) => {
    each(["get", "create"], (name) =>
      replace(realm.CredentialsContainer && realm.CredentialsContainer.prototype, name, (own) =>
        ({ [name](options) {
          let asked;
          try { asked = passkeyAsked(options); } catch (error) { return apply(reject, Pending, [error]); }
          const self = this, given = asked.given;
          if (!asked.passkey) return apply(own, self, [given]);
          return answeredBy("passkey", (n, allow) => {
            if (!allow) { done(n); throw refused(); }
            const call = apply(own, self, [given]);
            apply(then, call, [() => done(n), () => done(n)]);
            return call;
          });
        } })[name]));
    // The quiet request is never offered: a passkey picked from Chrome's own
    // list would skip the ask, so a site uses its passkey button instead.
    const credential = realm.PublicKeyCredential;
    replace(credential, "isConditionalMediationAvailable", () =>
      function isConditionalMediationAvailable() { return new Pending((resolve) => resolve(false)); });
    replace(credential, "getClientCapabilities", (own) =>
      function getClientCapabilities() {
        return apply(then, apply(own, credential, []), [
          (found) => ({ ...found, conditionalGet: false, conditionalCreate: false }),
        ]);
      });
    replace(credential, "isUserVerifyingPlatformAuthenticatorAvailable", (own) =>
      function isUserVerifyingPlatformAuthenticatorAvailable() {
        return answeredBy("platform", (n, allow) => { done(n); return allow ? apply(own, credential, []) : false; });
      });
  };
  guardPasskeys(globalThis);
  const guardReads = (owner) =>
    each(["read", "readText"], (name) =>
      replace(owner, name, (own) =>
        ({ [name]() { return asking("clipboard", own, this, arguments); } })[name]));
  // A write and a copy are told, never what they hold: the host reads its own
  // clipboard once the write ends, for a captain's window on another computer.
  // Unheld, a write is refused here, before the browser's own grant: in
  // Chrome's kept profile that grant is by site, so it also covers a page
  // the crewmate drives in another browser of the profile.
  const guardWrites = (owner, told) =>
    each(["write", "writeText"], (name) =>
      replace(owner, name, (own) =>
        ({ [name]() {
          if (!held) return apply(reject, Pending, [refused()]);
          if (!told) return apply(own, this, arguments);
          say("write");
          const call = apply(own, this, arguments);
          Promise.resolve(call).then(() => say("written"), () => say("refused"));
          return call;
        } })[name]));
  // Unheld, a copy or cut command is refused as a browser refuses one no
  // click asked for. The name is read once, so the command checked is the
  // command run.
  const guardCommands = (owner) =>
    replace(owner, "execCommand", (own) =>
      function execCommand(command) {
        if (arguments.length === 0) return apply(own, this, arguments);
        const name = \`\${command}\`;
        const named = apply(lower, name, []);
        if (!held && (named === "copy" || named === "cut")) return false;
        return apply(own, this, [name, arguments[1], arguments[2]]);
      });
  guardReads(globalThis.Clipboard && Clipboard.prototype);
  guardWrites(globalThis.Clipboard && Clipboard.prototype, true);
  guardCommands(globalThis.Document && Document.prototype);
  // A window the page opens has its own guard at once in Chrome's engine, and
  // in the built-in engine only once the host reaches it: until then this
  // page's guard covers its clipboard reads, writes and copy commands, its
  // passkey requests, its camera and microphone requests and the copies it
  // makes of their tracks, and the windows it opens, while it keeps the
  // globals it opened with. document.open given three arguments opens a window, as the
  // HTML standard makes it window.open.
  const guardOpened = (opened) => {
    try {
      const clipboard = opened.Clipboard && opened.Clipboard.prototype;
      guardReads(clipboard);
      guardWrites(clipboard, false);
      guardCommands(opened.Document && opened.Document.prototype);
      guardPasskeys(opened);
      guardMedia(opened);
      guardOpen(opened);
    } catch {
      // No window, or one of another site, which the page cannot reach into.
    }
    return opened;
  };
  const guardOpen = (owner) => {
    replace(owner, "open", (own) =>
      function open() { return guardOpened(apply(own, this, arguments)); });
    replace(owner.Document && owner.Document.prototype, "open", (own) =>
      function open() {
        const made = apply(own, this, arguments);
        return arguments.length > 2 ? guardOpened(made) : made;
      });
  };
  guardOpen(globalThis);
  // A copy or cut is told as it starts and, once the page's handlers and the
  // browser's own copy ran, whether it put words, so the host reads its
  // clipboard only after a copy that did, never before a press: on Linux
  // that read holds the page's computer until something else wakes it. A
  // handler that cancels the copy puts the data it set on the event, and
  // otherwise the browser puts the selected words, which a cut takes only
  // where they may be edited. The page's own script may replace the calls
  // the guard reads a copy's data and selection with, so it keeps the ones
  // they had before that script ran.
  const getter = (owner, name) => {
    const found = owner && Object.getOwnPropertyDescriptor(owner, name);
    return found && found.get;
  };
  const later = setTimeout;
  const selectionOf = getSelection;
  const selectionText = Selection.prototype.toString;
  const clipboardData = getter(globalThis.ClipboardEvent && ClipboardEvent.prototype, "clipboardData");
  const prevented = getter(Event.prototype, "defaultPrevented");
  const phase = getter(Event.prototype, "eventPhase");
  const dataTransfer = globalThis.DataTransfer && DataTransfer.prototype;
  const dataTypes = getter(dataTransfer, "types");
  const copies = new WeakMap();
  // Only while the copy is dispatched: after it the data reads as empty and takes no change.
  const noteData = (owner, names) => {
    for (const name of names) {
      replace(owner, name, (own) => ({ [name]() {
        const result = own.apply(this, arguments);
        const copy = copies.get(this);
        if (copy && phase.call(copy.event) !== 0) copy.put = dataTypes.call(copy.data).length > 0;
        return result;
      } })[name]);
    }
  };
  noteData(dataTransfer, ["setData", "clearData"]);
  noteData(globalThis.DataTransferItemList && DataTransferItemList.prototype, ["add", "remove", "clear"]);
  // Each read of a copy's items gives a new list, so every list read is tied to its copy.
  const items = dataTransfer && Object.getOwnPropertyDescriptor(dataTransfer, "items");
  if (items && items.get) {
    const own = items.get;
    const tied = { get items() {
      const list = own.call(this);
      const copy = copies.get(this);
      if (copy) copies.set(list, copy);
      return list;
    } };
    Object.defineProperty(dataTransfer, "items", { ...items, get: getter(tied, "items") });
  }
  const editable = (node) => {
    const element = node && (node.nodeType === 1 ? node : node.parentElement);
    return !!element && element.isContentEditable;
  };
  const selectedWords = (cut) => {
    let field = document.activeElement;
    while (field && field.shadowRoot && field.shadowRoot.activeElement) field = field.shadowRoot.activeElement;
    if (field instanceof HTMLInputElement || field instanceof HTMLTextAreaElement) {
      let start = null, end = null;
      try { start = field.selectionStart; end = field.selectionEnd; } catch {}
      if (typeof start === "number" && typeof end === "number") {
        return end > start && (!cut || (!field.readOnly && !field.disabled));
      }
    }
    const selection = selectionOf.call(globalThis);
    if (!selection || selectionText.call(selection) === "") return false;
    return !cut || (editable(selection.anchorNode) && editable(selection.focusNode));
  };
  const stopNow = Event.prototype.stopImmediatePropagation;
  const unselect = Selection.prototype.removeAllRanges;
  for (const type of ["copy", "cut"]) {
    addEventListener(type, (event) => {
      if (!event.isTrusted) return;
      // Unheld, a copy command the wrapper above never saw, such as one run
      // through a function the page took from a window it opened before that
      // window's guard ran, still writes nothing: no handler of the page's
      // sets words, and the browser's own copy, which looks at the selection
      // only after this event, finds none.
      if (!held) {
        apply(stopNow, event, []);
        const selection = apply(selectionOf, globalThis, []);
        if (selection) apply(unselect, selection, []);
        return;
      }
      const data = clipboardData && clipboardData.call(event);
      const copy = { event, data, put: false };
      if (data && dataTypes && phase) copies.set(data, copy);
      const words = selectedWords(type === "cut");
      say("copy");
      later(() => say((prevented.call(event) ? copy.put : words) ? "copied" : "copied nothing"));
    }, true);
  }
  // A right click whose menu the page left to the browser, which draws none of its own.
  addEventListener("contextmenu", (event) => {
    if (!event.defaultPrevented) say("menu");
  });
  replace(globalThis.Notification, "requestPermission", (own) =>
    function requestPermission(callback) {
      if (Notification.permission === "granted") return apply(own, this, arguments);
      return answeredBy("notifications", (n, allow) => {
        done(n);
        if (allow) return apply(own, Notification, [callback]);
        if (typeof callback === "function") callback("denied");
        return "denied";
      });
    });
  Object.defineProperty(window, "print", {
    value: function print() { say("print"); },
    writable: true,
    configurable: true,
  });
  const isColor = (el) => el instanceof HTMLInputElement && el.type === "color";
  addEventListener("click", (event) => {
    if (isColor(event.composedPath()[0])) { event.preventDefault(); say("color"); }
  }, true);
  const showPicker = HTMLInputElement.prototype.showPicker;
  HTMLInputElement.prototype.showPicker = function () {
    if (isColor(this)) { say("color"); return; }
    return showPicker.call(this);
  };
  const loads = new RegExp(${JSON.stringify(`^(?:${BROWSER_SCHEMES.join("|")}):`)}, "i");
  const appAddress = (value) => {
    try {
      const href = new URL(String(value), document.baseURI).href;
      return loads.test(href) ? "" : href;
    } catch { return ""; }
  };
  const refuseApp = (where, href) => say("app " + where + " " + href);
  const place = window.top === window ? "top" : "frame";
  if (globalThis.navigation) {
    navigation.addEventListener("navigate", (event) => {
      const href = appAddress(event.destination.url);
      if (!href || !event.cancelable) return;
      event.preventDefault();
      refuseApp(place, href);
    });
  }
  // A field named action or method hides the form's own, so the form's getters
  // are read as they were before the page's script ran.
  const formReads = {
    action: Object.getOwnPropertyDescriptor(HTMLFormElement.prototype, "action").get,
    method: Object.getOwnPropertyDescriptor(HTMLFormElement.prototype, "method").get,
  };
  addEventListener("submit", (event) => {
    const form = event.target, by = event.submitter;
    if (!(form instanceof HTMLFormElement)) return;
    const pick = (attribute, byName, formName) =>
      by && by.hasAttribute && by.hasAttribute(attribute) ? by[byName] : formReads[formName].call(form);
    if (String(pick("formmethod", "formMethod", "method")).toLowerCase() === "dialog") return;
    const href = appAddress(pick("formaction", "formAction", "action"));
    if (!href) return;
    event.preventDefault();
    refuseApp(place, href);
  }, true);
  const frame = globalThis.HTMLIFrameElement && HTMLIFrameElement.prototype;
  const src = frame && Object.getOwnPropertyDescriptor(frame, "src");
  if (src && src.set) {
    Object.defineProperty(frame, "src", { ...src, set(value) {
      const href = appAddress(value);
      if (href) { refuseApp("frame", href); return; }
      src.set.call(this, value);
    } });
  }
  replace(globalThis.Element && Element.prototype, "setAttribute", (own) =>
    function setAttribute(name, value) {
      if (this instanceof HTMLIFrameElement && String(name).toLowerCase() === "src") {
        const href = appAddress(value);
        if (href) { refuseApp("frame", href); return; }
      }
      return own.apply(this, arguments);
    });
})();`;
}
