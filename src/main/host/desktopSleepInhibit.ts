import { existsSync } from "node:fs";
import { join } from "node:path";
import { firstValue, gioNative, openDbus } from "./linuxDbus";

/**
 * The desktop's own block on idle sleep, asked over the session bus
 * (docs/helper.md, "Staying awake while it works"): GNOME's session manager,
 * which Cinnamon, MATE and others also answer as, with its suspend flag
 * alone, or the freedesktop power service KDE and Xfce answer. These are the
 * two services a desktop's idle sleep obeys, and the calls Electron's
 * `prevent-app-suspension` makes; that blocker is not used because on Linux
 * it also suspends the screen saver, which keeps the display on, and never
 * says whether a desktop took it.
 */
export type DesktopInhibitHold = {
  /** Whether the service that took it still runs, so the block still stands. */
  standing(): Promise<boolean>;
  release(): Promise<void>;
};

export type DesktopInhibitor = {
  /** Takes the block; undefined where no desktop service took one. */
  take(): Promise<DesktopInhibitHold | undefined>;
};

type InhibitService = {
  name: string;
  path: string;
  interface: string;
  release: string;
  /** Its arguments: the app and the reason, with GNOME's window and flags. */
  gnome: boolean;
};

const SERVICES: readonly InhibitService[] = [
  {
    name: "org.gnome.SessionManager",
    path: "/org/gnome/SessionManager",
    interface: "org.gnome.SessionManager",
    // i18n-exempt: a D-Bus method name
    release: "Uninhibit",
    gnome: true,
  },
  {
    name: "org.freedesktop.PowerManagement",
    path: "/org/freedesktop/PowerManagement/Inhibit",
    interface: "org.freedesktop.PowerManagement.Inhibit",
    release: "UnInhibit",
    gnome: false,
  },
];

/** `GSM_INHIBITOR_FLAG_SUSPEND`: suspending the session, never marking it idle, which would keep the display on. */
const GNOME_INHIBIT_SUSPEND = 4;
/** `G_DBUS_CALL_FLAGS_NO_AUTO_START`: a service that is not running is no desktop to ask. */
const NO_AUTO_START = 1;

/**
 * The session bus's address, or undefined where this user has none. GIO's
 * own lookup is not used: with a display and no bus it starts a bus.
 */
export function sessionBusAddress(env: NodeJS.ProcessEnv): string | undefined {
  const named = env.DBUS_SESSION_BUS_ADDRESS;
  if (named) return named.startsWith("autolaunch:") ? undefined : named;
  if (!env.XDG_RUNTIME_DIR) return undefined;
  const socket = join(env.XDG_RUNTIME_DIR, "bus");
  return existsSync(socket) ? `unix:path=${socket}` : undefined;
}

type Bus = {
  /** One call, its first answered value read as a number or a text; undefined when it was refused. */
  ask(
    to: { name: string; path: string; interface: string },
    method: string,
    args: readonly (string | number)[],
    answer: "(u)" | "(s)" | null,
  ): Promise<number | string | undefined>;
  close(): Promise<void>;
};

/** A connection of this block's own, so closing it, or this process's end, lets the desktop drop the block. */
async function openBus(address: string): Promise<Bus | undefined> {
  const bus = await openDbus(address);
  if (!bus) return undefined;
  const gio = gioNative();
  return {
    ask: (to, method, args, answer) =>
      bus.ask({
        to: to.name,
        path: to.path,
        iface: to.interface,
        method,
        args,
        answer,
        flags: NO_AUTO_START,
        read: (said) =>
          answer
            ? firstValue(said, (value) =>
                answer === "(u)"
                  ? (gio.readNumber(value) as number)
                  : (gio.readText(value, null) as string),
              )
            : 0,
      }),
    close: () => bus.close(),
  };
}

const BUS_ITSELF = {
  name: "org.freedesktop.DBus",
  path: "/org/freedesktop/DBus",
  interface: "org.freedesktop.DBus",
};

export function desktopInhibitor(
  env: NodeJS.ProcessEnv,
  words: { app: string; reason: string },
): DesktopInhibitor {
  return {
    take: async () => {
      const address = sessionBusAddress(env);
      const bus = address ? await openBus(address) : undefined;
      if (!bus) return undefined;
      const ownerOf = (name: string) => bus.ask(BUS_ITSELF, "GetNameOwner", [name], "(s)");
      try {
        for (const service of SERVICES) {
          const owner = await ownerOf(service.name);
          if (owner === undefined) continue;
          const cookie = await bus.ask(
            service,
            // i18n-exempt: a D-Bus method name
            "Inhibit",
            service.gnome
              ? [words.app, 0, words.reason, GNOME_INHIBIT_SUSPEND]
              : [words.app, words.reason],
            "(u)",
          );
          if (cookie === undefined) continue;
          return {
            standing: async () => (await ownerOf(service.name)) === owner,
            release: async () => {
              await bus.ask(service, service.release, [cookie], null);
              await bus.close();
            },
          };
        }
      } catch (error) {
        await bus.close();
        throw error;
      }
      await bus.close();
      return undefined;
    },
  };
}
