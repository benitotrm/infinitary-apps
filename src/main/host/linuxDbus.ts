import koffi from "koffi";
import { secretNativeCall } from "./linuxSecretCustody";

/**
 * The host's own D-Bus calls on Linux, through GIO: the desktop's block on
 * idle sleep on the session bus (`desktopSleepInhibit.ts`) and GeoClue's
 * position on the system bus (`linuxGeoclue.ts`). Each call runs on a koffi
 * worker thread, so a service that is slow to answer never holds the main
 * process.
 */

/** `G_DBUS_CONNECTION_FLAGS_AUTHENTICATION_CLIENT | MESSAGE_BUS_CONNECTION`. */
const BUS_CLIENT = 1 | 8;

export const isNull = (pointer: unknown) => pointer == null || pointer === 0n || pointer === 0;

let native: Gio | undefined;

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
    readNumber: glib.func("g_variant_get_uint32", "uint32", ["void *"]),
    readDouble: glib.func("g_variant_get_double", "double", ["void *"]),
    variantUnref: glib.func("g_variant_unref", "void", ["void *"]),
  };
}

export type Gio = ReturnType<typeof bindGio>;

/** GLib and GIO, bound on first use, so a computer that never calls a bus never loads them. */
export function gioNative(): Gio {
  native ??= bindGio();
  return native;
}

/** A call's argument: a text, a number (`u`), or a value boxed as a variant (`v`). */
export type BusArg = string | number | { boxed: string | number };

export type BusCall<T> = {
  /** The service's bus name. */
  to: string;
  path: string;
  iface: string;
  method: string;
  args: readonly BusArg[];
  /** The answer's type, such as `(s)`, or null where the answer is not read. */
  answer: string | null;
  /** Reads the answer before it is freed. */
  read: (answer: unknown) => T;
  /** `GDBusCallFlags`. */
  flags?: number;
  /** -1 is GIO's own limit. */
  timeoutMs?: number;
};

/** One connection to a bus, its calls one at a time, none after the close. */
export type Dbus = {
  /** A call's read answer; undefined when the service refused it. Rejects only where the call could not run. */
  ask<T>(call: BusCall<T>): Promise<T | undefined>;
  close(): Promise<void>;
};

/** The first value of an answer, read and freed. */
export function firstValue<T>(answer: unknown, read: (value: unknown) => T): T {
  const gio = gioNative();
  const value = gio.child(answer, 0);
  try {
    return read(value);
  } finally {
    gio.variantUnref(value);
  }
}

/** A connection of the caller's own: a service drops what the caller asked of it when the connection closes or this process ends. */
export async function openDbus(address: string): Promise<Dbus | undefined> {
  const gio = gioNative();
  const error: [unknown] = [null];
  const bus = await secretNativeCall(gio.connect, address, BUS_CLIENT, null, null, error);
  if (!isNull(error[0])) gio.errorFree(error[0]);
  if (isNull(bus)) return undefined;
  // One call at a time, and none after the close: each runs on a worker
  // thread with the bare pointer the close frees.
  let last: Promise<unknown> = Promise.resolve();
  let closed = false;
  const inTurn = <T>(run: () => Promise<T>): Promise<T> => {
    const done = last.then(run);
    last = done.catch(() => {});
    return done;
  };
  const value = (arg: BusArg): unknown =>
    typeof arg === "object"
      ? gio.boxed(value(arg.boxed))
      : typeof arg === "string"
        ? gio.text(arg)
        : gio.number(arg);
  const askNow = async <T>(call: BusCall<T>): Promise<T | undefined> => {
    if (closed) return undefined;
    const params = gio.sink(gio.tuple(call.args.map(value), call.args.length));
    const type = call.answer ? gio.typeNew(call.answer) : null;
    const failed: [unknown] = [null];
    try {
      const said = await secretNativeCall(
        gio.call,
        bus,
        call.to,
        call.path,
        call.iface,
        call.method,
        params,
        type,
        call.flags ?? 0,
        call.timeoutMs ?? -1,
        null,
        failed,
      );
      if (!isNull(failed[0])) gio.errorFree(failed[0]);
      if (isNull(said)) return undefined;
      try {
        return call.read(said);
      } finally {
        gio.variantUnref(said);
      }
    } finally {
      if (type) gio.typeFree(type);
      gio.variantUnref(params);
    }
  };
  return {
    ask: (call) => inTurn(() => askNow(call)),
    close: () =>
      inTurn(async () => {
        if (closed) return;
        closed = true;
        await secretNativeCall(gio.close, bus, null, null).catch(() => {});
        gio.unref(bus);
      }),
  };
}
