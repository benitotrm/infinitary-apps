import { settingFrom } from "@shared/envSettings";
import koffi from "koffi";
import { secretNativeCall } from "./linuxSecretCustody";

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
/** `G_DBUS_CONNECTION_FLAGS_AUTHENTICATION_CLIENT | MESSAGE_BUS_CONNECTION`. */
const BUS_CLIENT = 1 | 8;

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

const isNull = (pointer: unknown) => pointer == null || pointer === 0n || pointer === 0;

let native: ReturnType<typeof bindGio> | undefined;

function bindGio() {
  const glib = koffi.load("libglib-2.0.so.0");
  const gio = koffi.load("libgio-2.0.so.0");
  const objects = koffi.load("libgobject-2.0.so.0");
  const outError = koffi.out(koffi.pointer("void *"));
  // i18n-exempt: C declarations, read by no one
  return {
    connect: gio.func("g_dbus_connection_new_for_address_sync", "void *", [
      "const char *",
      "int",
      "void *",
      "void *",
      outError,
    ]),
    call: gio.func("g_dbus_connection_call_sync", "void *", [
      "void *",
      "const char *",
      "const char *",
      "const char *",
      "const char *",
      "void *",
      "void *",
      "int",
      "int",
      "void *",
      outError,
    ]),
    close: gio.func("g_dbus_connection_close_sync", "int", ["void *", "void *", "void *"]),
    unref: objects.func("g_object_unref", "void", ["void *"]),
    errorFree: glib.func("g_error_free", "void", ["void *"]),
    typeNew: glib.func("g_variant_type_new", "void *", ["const char *"]),
    typeFree: glib.func("g_variant_type_free", "void", ["void *"]),
    text: glib.func("g_variant_new_string", "void *", ["const char *"]),
    number: glib.func("g_variant_new_uint32", "void *", ["uint32"]),
    boxed: glib.func("g_variant_new_variant", "void *", ["void *"]),
    tuple: glib.func("g_variant_new_tuple", "void *", ["void **", "size_t"]),
    sink: glib.func("g_variant_ref_sink", "void *", ["void *"]),
    child: glib.func("g_variant_get_child_value", "void *", ["void *", "size_t"]),
    unboxed: glib.func("g_variant_get_variant", "void *", ["void *"]),
    lookup: glib.func("g_variant_lookup_value", "void *", ["void *", "const char *", "void *"]),
    readText: glib.func("g_variant_get_string", "const char *", ["void *", "void *"]),
    readDouble: glib.func("g_variant_get_double", "double", ["void *"]),
    variantUnref: glib.func("g_variant_unref", "void", ["void *"]),
  };
}

type Gio = ReturnType<typeof bindGio>;
/** A call's argument: a text, a number, or a value boxed as a variant (`v`). */
type Arg = string | number | { boxed: string | number };

/** One connection to the bus, its calls one at a time, none after the close. */
type Bus = {
  /** A call's answer, read by `read` before it is freed; undefined when it was refused. */
  ask<T>(
    path: string,
    iface: string,
    method: string,
    args: readonly Arg[],
    answer: string | null,
    read: (answer: unknown) => T,
    timeoutMs?: number,
  ): Promise<T | undefined>;
  close(): Promise<void>;
};

async function openBus(gio: Gio, address: string): Promise<Bus | undefined> {
  const error: [unknown] = [null];
  const bus = await secretNativeCall(gio.connect, address, BUS_CLIENT, null, null, error).catch(
    () => null,
  );
  if (!isNull(error[0])) gio.errorFree(error[0]);
  if (isNull(bus)) return undefined;
  // Each call runs on a worker thread with the bare pointer the close frees.
  let last: Promise<unknown> = Promise.resolve();
  let closed = false;
  const inTurn = <T>(run: () => Promise<T>): Promise<T> => {
    const done = last.then(run);
    last = done.catch(() => {});
    return done;
  };
  const value = (arg: Arg): unknown =>
    typeof arg === "object"
      ? gio.boxed(value(arg.boxed))
      : typeof arg === "string"
        ? gio.text(arg)
        : gio.number(arg);
  return {
    ask: (path, iface, method, args, answer, read, timeoutMs = -1) =>
      inTurn(async () => {
        if (closed) return undefined;
        const params = gio.sink(gio.tuple(args.map(value), args.length));
        const type = answer ? gio.typeNew(answer) : null;
        const failed: [unknown] = [null];
        try {
          const said = await secretNativeCall(
            gio.call,
            bus,
            SERVICE,
            path,
            iface,
            method,
            params,
            type,
            0,
            timeoutMs,
            null,
            failed,
          ).catch(() => null);
          if (!isNull(failed[0])) gio.errorFree(failed[0]);
          if (isNull(said)) return undefined;
          try {
            return read(said);
          } finally {
            gio.variantUnref(said);
          }
        } finally {
          if (type) gio.typeFree(type);
          gio.variantUnref(params);
        }
      }),
    close: () =>
      inTurn(async () => {
        if (closed) return;
        closed = true;
        await secretNativeCall(gio.close, bus, null, null).catch(() => {});
        gio.unref(bus);
      }),
  };
}

/** The first value of an answer, read and freed. */
function first<T>(gio: Gio, answer: unknown, read: (value: unknown) => T): T {
  const value = gio.child(answer, 0);
  try {
    return read(value);
  } finally {
    gio.variantUnref(value);
  }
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
      native ??= bindGio();
      const gio = native;
      const bus = await openBus(gio, address);
      if (!bus) return undefined;
      const text = (answer: unknown) =>
        first(gio, answer, (value) => gio.readText(value, null) as string);
      const property = (client: string, name: string) =>
        bus.ask(client, PROPERTIES, MEMBER.get, [CLIENT, name], "(v)", (answer) =>
          first(gio, answer, (boxed) => {
            const inner = gio.unboxed(boxed);
            try {
              return gio.readText(inner, null) as string;
            } finally {
              gio.variantUnref(inner);
            }
          }),
        );
      const positionAt = (path: string) =>
        bus.ask(path, PROPERTIES, MEMBER.getAll, [LOCATION], "(a{sv})", (answer) =>
          first(gio, answer, (properties) => positionOf(gio, properties)),
        );
      let ended = false;
      const end = async (client?: string) => {
        ended = true;
        if (client) await bus.ask(client, CLIENT, MEMBER.stop, [], null, () => true);
        await bus.close();
      };
      const client = await bus.ask(MANAGER_PATH, MANAGER, MEMBER.getClient, [], "(o)", text);
      if (!client) {
        await end();
        return undefined;
      }
      const set = (name: string, arg: string | number) =>
        bus.ask(client, PROPERTIES, MEMBER.set, [CLIENT, name, { boxed: arg }], null, () => true);
      const started =
        (await set("DesktopId", DESKTOP_ID)) &&
        (await set("RequestedAccuracyLevel", EXACT)) &&
        (await bus.ask(client, CLIENT, MEMBER.start, [], null, () => true, START_MS));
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
