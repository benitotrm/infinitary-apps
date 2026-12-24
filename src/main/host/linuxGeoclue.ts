import { settingFrom } from "@shared/envSettings";
import { type BusArg, firstValue, type Gio, gioNative, isNull, openDbus } from "./linuxDbus";

/**
 * The computer's own position on Linux, from GeoClue, the desktop's location
 * service on the system bus (docs/task-browser.md, "A site's asks"). Neither
 * engine reads it there: Electron's and Chrome's Linux location is a
 * network lookup that needs Wi-Fi and Google's key, so a page the captain
 * allowed gets GeoClue's position through the page's own location override
 * (`pageLocation.ts`). Windows and macOS engines read their system's
 * location service themselves.
 */
export type ComputerPosition = {
  latitude: number;
  longitude: number;
  /** In meters. */
  accuracy: number;
  /** In meters, where the service knows it. */
  altitude?: number;
  /** In degrees from north, where the service knows it. */
  heading?: number;
  /** In meters per second, where the service knows it. */
  speed?: number;
};

/** A follow of the computer's position that the service answered with a first one. */
export type LocationFollow = {
  position: ComputerPosition;
  /** Ends the follow; the service drops the request with the connection. */
  stop(): Promise<void>;
};

export type ComputerLocation = {
  /**
   * Starts following the computer's position: the first one the service
   * gives, with each later one told to `onMove` while `wanted` says yes, or
   * undefined when the service is absent, refused, or gave none within its
   * wait. The follow ends itself once `wanted` says no.
   */
  follow(
    onMove: (position: ComputerPosition) => void,
    wanted: () => boolean,
  ): Promise<LocationFollow | undefined>;
};

/** The desktop entry the Linux packages install (`desktopName` in electron-builder.linux.yml): GeoClue refuses Start from an app that names none, and its configuration's per-app sections go by it. */
const DESKTOP_ID = "infinitary";
/** `GCLUE_ACCURACY_LEVEL_EXACT`: the page gets the position as precise as the service has it. */
const EXACT = 8;
/**
 * How long Start may take: GeoClue asks no one for an app outside a Flatpak
 * and answers at once where the desktop's agent runs, and otherwise after
 * waiting 5 s for one to start (`DEFAULT_AGENT_STARTUP_WAIT_SECS`), so this
 * is that wait with room for a loaded computer.
 */
const START_MS = 10_000;
/** How long, after Start, the service has to give a first position before the page is left to the engine's own. */
const FIRST_POSITION_MS = 10_000;
/** How often the follow reads whether the service moved to a new position. */
const POLL_MS = 1_000;
/** GeoClue's `-G_MAXDOUBLE`, its word for an altitude it does not know. */
const UNKNOWN_ALTITUDE = -Number.MAX_VALUE;

// i18n-exempt: GeoClue's D-Bus method and property names
const MEMBER = {
  getClient: "GetClient",
  get: "Get",
  getAll: "GetAll",
  set: "Set",
  start: "Start",
  stop: "Stop",
  location: "Location",
  latitude: "Latitude",
  longitude: "Longitude",
  accuracy: "Accuracy",
  altitude: "Altitude",
  heading: "Heading",
  speed: "Speed",
} as const;

const SERVICE = "org.freedesktop.GeoClue2";
const MANAGER_PATH = "/org/freedesktop/GeoClue2/Manager";
const MANAGER = "org.freedesktop.GeoClue2.Manager";
const CLIENT = "org.freedesktop.GeoClue2.Client";
const LOCATION = "org.freedesktop.GeoClue2.Location";
const PROPERTIES = "org.freedesktop.DBus.Properties";
/** The system bus where its address is not named (the D-Bus specification's default). */
const SYSTEM_BUS = "unix:path=/run/dbus/system_bus_socket";

/**
 * The bus GeoClue is asked on: the system bus, or for a development or
 * end-to-end run the one INFINITARY_LOCATION_BUS names, where an empty
 * setting names none, so a journey never reads this computer's own position.
 * A packaged build always asks the system bus.
 */
export function locationBusAddress(
  env: Readonly<Record<string, string | undefined>>,
  packaged: boolean,
): string | undefined {
  const named = packaged ? undefined : settingFrom(env, "LOCATION_BUS");
  if (named !== undefined) return named.trim() || undefined;
  return env.DBUS_SYSTEM_BUS_ADDRESS || SYSTEM_BUS;
}

/** A Location object's properties as a position, or undefined where they hold none a page could use. */
function positionOf(gio: Gio, properties: unknown): ComputerPosition | undefined {
  const double = gio.typeNew("d");
  try {
    const read = (name: string): number | undefined => {
      const found = gio.lookup(properties, name, double);
      if (isNull(found)) return undefined;
      try {
        return gio.readDouble(found) as number;
      } finally {
        gio.variantUnref(found);
      }
    };
    const latitude = read(MEMBER.latitude);
    const longitude = read(MEMBER.longitude);
    const accuracy = read(MEMBER.accuracy);
    if (
      latitude === undefined ||
      longitude === undefined ||
      accuracy === undefined ||
      !(Math.abs(latitude) <= 90 && Math.abs(longitude) <= 180 && accuracy >= 0)
    )
      return undefined;
    const altitude = read(MEMBER.altitude);
    const heading = read(MEMBER.heading);
    const speed = read(MEMBER.speed);
    return {
      latitude,
      longitude,
      accuracy,
      ...(altitude !== undefined && Number.isFinite(altitude) && altitude > UNKNOWN_ALTITUDE
        ? { altitude }
        : {}),
      // GeoClue says -1 for a heading or speed it does not know.
      ...(heading !== undefined && heading >= 0 ? { heading } : {}),
      ...(speed !== undefined && speed >= 0 ? { speed } : {}),
    };
  } finally {
    gio.typeFree(double);
  }
}

/**
 * GeoClue's client on a connection of the follow's own: GeoClue keeps a
 * client only while the connection that made it lasts, so closing it, or
 * this process's end, drops the request. Each new position is a new
 * Location object, so the follow reads the client's `Location` path and
 * reads the object again when the path moves; signals are not used, since
 * they need a GLib main loop the core's tests do not run.
 */
export function geoclueLocation(address: string): ComputerLocation {
  return {
    follow: async (onMove, wanted) => {
      const gio = gioNative();
      const bus = await openDbus(address).catch(() => undefined);
      if (!bus) return undefined;
      // A call that could not run reads as one GeoClue refused, so the follow still ends and closes.
      const ask = <T>(
        path: string,
        iface: string,
        method: string,
        args: readonly BusArg[],
        answer: string | null,
        read: (answer: unknown) => T,
        timeoutMs?: number,
      ) =>
        bus
          .ask({ to: SERVICE, path, iface, method, args, answer, read, timeoutMs })
          .catch(() => undefined);
      const text = (answer: unknown) =>
        firstValue(answer, (value) => gio.readText(value, null) as string);
      const property = (client: string, name: string) =>
        ask(client, PROPERTIES, MEMBER.get, [CLIENT, name], "(v)", (answer) =>
          firstValue(answer, (boxed) => {
            const inner = gio.unboxed(boxed);
            try {
              return gio.readText(inner, null) as string;
            } finally {
              gio.variantUnref(inner);
            }
          }),
        );
      const positionAt = (path: string) =>
        ask(path, PROPERTIES, MEMBER.getAll, [LOCATION], "(a{sv})", (answer) =>
          firstValue(answer, (properties) => positionOf(gio, properties)),
        );
      let ended = false;
      const end = async (client?: string) => {
        ended = true;
        if (client) await ask(client, CLIENT, MEMBER.stop, [], null, () => true);
        await bus.close();
      };
      const client = await ask(MANAGER_PATH, MANAGER, MEMBER.getClient, [], "(o)", text);
      if (!client) {
        await end();
        return undefined;
      }
      const set = (name: string, arg: string | number) =>
        ask(client, PROPERTIES, MEMBER.set, [CLIENT, name, { boxed: arg }], null, () => true);
      const started =
        (await set("DesktopId", DESKTOP_ID)) &&
        (await set("RequestedAccuracyLevel", EXACT)) &&
        (await ask(client, CLIENT, MEMBER.start, [], null, () => true, START_MS));
      if (!started) {
        await end();
        return undefined;
      }
      const until = Date.now() + FIRST_POSITION_MS;
      let at: string | undefined;
      let position: ComputerPosition | undefined;
      while (!position && Date.now() < until && wanted()) {
        at = await property(client, MEMBER.location);
        if (at && at !== "/") position = await positionAt(at);
        if (!position) await new Promise((resolve) => setTimeout(resolve, POLL_MS / 4));
      }
      if (!position) {
        await end(client);
        return undefined;
      }
      const poll = async () => {
        if (ended) return;
        if (!wanted()) {
          await end(client);
          return;
        }
        const now = await property(client, MEMBER.location);
        if (ended) return;
        if (now && now !== "/" && now !== at) {
          at = now;
          const moved = await positionAt(now);
          if (moved && !ended) onMove(moved);
        }
        setTimeout(() => void poll(), POLL_MS).unref?.();
      };
      setTimeout(() => void poll(), POLL_MS).unref?.();
      return { position, stop: () => (ended ? Promise.resolve() : end(client)) };
    },
  };
}
