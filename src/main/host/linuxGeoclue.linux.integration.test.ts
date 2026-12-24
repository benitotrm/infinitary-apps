import { execFileSync, spawn, spawnSync } from "node:child_process";
import {
  chmodSync,
  copyFileSync,
  existsSync,
  lstatSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  readlinkSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import {
  endSession,
  installed,
  installsHere,
  runsOnLinux,
  scratchSession,
  sessionBus,
  throwaway,
} from "../../../tests/helpers/linuxSession";
import { hostEnv } from "../../core/hostEnv";
import { type ComputerPosition, geoclueLocation } from "./linuxGeoclue";

/**
 * The computer's position from a REAL GeoClue (a probe, docs/test-cohorts.md).
 *
 * Intent: a site's location request the person allowed gets the position of
 * the computer's own location service, on Linux too, where neither engine
 * reads GeoClue; the follow ends at Return control and when its page has
 * gone, and a computer whose service gives nothing leaves the page to the
 * engine (docs/task-browser.md, "A site's asks").
 *
 * GeoClue runs on a private system bus with its demo agent, which stands in
 * for the desktop's agent GeoClue waits for before it starts any client, in a
 * sandbox with no network and an /etc of its own. Its position comes from that /etc's `geolocation`, the
 * static source an administrator writes on a computer with no Wi-Fi, modem
 * or GPS, so nothing asks a network service or reads this computer's own
 * position. It runs where GeoClue, bubblewrap and dbus-daemon are installed;
 * a throwaway GitHub-hosted runner installs them first.
 */
const SERVICE = "/usr/libexec/geoclue";
const AGENT = "/usr/libexec/geoclue-2.0/demos/agent";
const PACKAGES = ["geoclue-2.0", "bubblewrap", "dbus-daemon", "libglib2.0-bin"];
const installedHere = () =>
  existsSync(SERVICE) && existsSync(AGENT) && ["bwrap", "dbus-daemon", "gdbus"].every(installed);
/** Whether bubblewrap may make its namespaces here, which Ubuntu's AppArmor may refuse it. */
const sandboxes = () =>
  spawnSync("bwrap", ["--dev-bind", "/", "/", "--unshare-net", "true"], {
    env: hostEnv(),
    stdio: "ignore",
  }).status === 0;
const ready = () => installedHere() && sandboxes();

const GREENWICH: ComputerPosition = {
  latitude: 51.4779,
  longitude: -0.0015,
  altitude: 46,
  accuracy: 25,
};
const WESTMINSTER: ComputerPosition = {
  latitude: 51.5007,
  longitude: -0.1246,
  altitude: 11,
  accuracy: 15,
};

/** A position as GeoClue's static source reads it from /etc/geolocation (geoclue(8), "static source"). */
const staticSource = ({ latitude, longitude, altitude, accuracy }: ComputerPosition) =>
  `${latitude}   # latitude\n${longitude}   # longitude\n${altitude}   # altitude\n${accuracy}   # accuracy radius\n`;

let sessionHome = "";
afterEach(async () => {
  if (sessionHome) await endSession(sessionHome);
  sessionHome = "";
});

/**
 * A system bus of the probe's own: anyone may own a name and call anyone,
 * and AppArmor does not mediate it, since the machine's profiles are written
 * for its own system bus.
 */
const busConfig = (
  socket: string,
) => `<!DOCTYPE busconfig PUBLIC "-//freedesktop//DTD D-Bus Bus Configuration 1.0//EN"
 "http://www.freedesktop.org/standards/dbus/1.0/busconfig.dtd">
<busconfig>
  <type>system</type>
  <listen>unix:path=${socket}</listen>
  <auth>EXTERNAL</auth>
  <apparmor mode="disabled"/>
  <policy context="default">
    <allow user="*"/>
    <allow own="*"/>
    <allow send_destination="*"/>
    <allow receive_sender="*"/>
  </policy>
</busconfig>
`;

/**
 * The machine's own /etc, entry by entry, in the sandbox's /etc, which is a
 * folder of the probe's own: GeoClue reads its own configuration and
 * the system's libraries' files from it, and the probe's `geolocation`
 * beside them. The folder itself is bound, not the file, since GeoClue
 * watches the folder for the file's changes.
 */
function machineEtc(): string[] {
  return readdirSync("/etc")
    .filter((name) => name !== "geolocation")
    .flatMap((name) => {
      const path = join("/etc", name);
      return lstatSync(path).isSymbolicLink()
        ? ["--symlink", readlinkSync(path), path]
        : ["--ro-bind-try", path, path];
    });
}

type Computer = {
  /** The probe's system bus, where GeoClue answers. */
  address: string;
  /** The sandbox's /etc/geolocation. */
  geolocation: string;
};

/**
 * A computer's system bus with GeoClue on it, its static source at
 * `position`, or none: or, with `service` false, a system bus GeoClue never
 * joins.
 */
async function computer(position?: ComputerPosition, service = true): Promise<Computer> {
  const { root, home, env } = scratchSession("geoclue-");
  sessionHome = home;
  await sessionBus(env);
  const config = join(root, "system.conf");
  writeFileSync(config, busConfig(join(root, "system_bus_socket")));
  const bus = spawn("dbus-daemon", ["--nofork", `--config-file=${config}`, "--print-address=1"], {
    env,
    stdio: ["ignore", "pipe", "inherit"],
  });
  const address = await new Promise<string>((resolve) =>
    createInterface({ input: bus.stdout }).once("line", (line) => resolve(line.trim())),
  );
  const etc = join(root, "etc");
  mkdirSync(etc);
  const geolocation = join(etc, "geolocation");
  if (position) writeFileSync(geolocation, staticSource(position));
  if (!service) return { address, geolocation };
  // A copy, since Ubuntu's AppArmor profile for the installed one holds it to the machine's own system bus.
  const copy = join(root, "geoclue");
  copyFileSync(SERVICE, copy);
  chmodSync(copy, 0o755);
  const system = { ...env, DBUS_SYSTEM_BUS_ADDRESS: address };
  spawn(
    "bwrap",
    ["--dev-bind", "/", "/", "--unshare-net", "--bind", etc, "/etc", ...machineEtc()].concat([
      "--",
      copy,
      "--timeout",
      "0",
    ]),
    // Its watch of /etc/geolocation reads the folder itself, never starting the session's gvfs.
    { env: { ...system, GIO_USE_VFS: "local" }, stdio: "ignore" },
  );
  spawn(AGENT, [], { env: system, stdio: "ignore" });
  await vi.waitFor(() => expect(owned(address)).toBe("(true,)"), { timeout: 10_000 });
  return { address, geolocation };
}

function gdbus(address: string, ...args: string[]): string {
  return execFileSync("gdbus", ["call", "--address", address, ...args], {
    env: hostEnv(),
    encoding: "utf8",
    // A bus that never answers fails the read, rather than holding the test past its limit.
    timeout: 5_000,
  }).trim();
}

const owned = (address: string) =>
  gdbus(
    address,
    "--dest",
    "org.freedesktop.DBus",
    "--object-path",
    "/org/freedesktop/DBus",
    "--method",
    "org.freedesktop.DBus.NameHasOwner",
    "org.freedesktop.GeoClue2",
  );

/** Whether any client's follow still runs in GeoClue: its Manager's own `InUse`. */
const inUse = ({ address }: Computer) =>
  gdbus(
    address,
    "--dest",
    "org.freedesktop.GeoClue2",
    "--object-path",
    "/org/freedesktop/GeoClue2/Manager",
    "--method",
    "org.freedesktop.DBus.Properties.Get",
    "org.freedesktop.GeoClue2.Manager",
    "InUse",
  );

describe.skipIf(!runsOnLinux(ready))("the computer's position from GeoClue", () => {
  installsHere(PACKAGES, installedHere);

  // A GitHub-hosted Ubuntu runner keeps unprivileged user namespaces to
  // programs AppArmor names, as Ubuntu does by default; the throwaway runner
  // lets bubblewrap make them while the probe runs, and puts it back after.
  let restrict: string | undefined;
  beforeAll(() => {
    if (!throwaway || sandboxes()) return;
    const setting = "/proc/sys/kernel/apparmor_restrict_unprivileged_userns";
    restrict = readFileSync(setting, "utf8").trim();
    execFileSync("sudo", ["-n", "sysctl", "-w", "kernel.apparmor_restrict_unprivileged_userns=0"], {
      env: hostEnv(),
      stdio: "inherit",
    });
  });
  afterAll(() => {
    if (restrict === undefined) return;
    execFileSync(
      "sudo",
      ["-n", "sysctl", "-w", `kernel.apparmor_restrict_unprivileged_userns=${restrict}`],
      { env: hostEnv(), stdio: "inherit" },
    );
  });

  it("gives the computer's position, follows its moves, and ends at stop", async () => {
    const here = await computer(GREENWICH);
    const moves: ComputerPosition[] = [];
    const follow = await geoclueLocation(here.address).follow(
      (moved) => moves.push(moved),
      () => true,
    );
    expect(follow?.position).toEqual(GREENWICH);
    expect(inUse(here)).toBe("(<true>,)");

    writeFileSync(here.geolocation, staticSource(WESTMINSTER));
    await expect.poll(() => moves, { timeout: 5_000 }).toEqual([WESTMINSTER]);

    await follow?.stop();
    await expect.poll(() => inUse(here)).toBe("(<false>,)");
  }, 20_000);

  it("ends a follow its page no longer wants", async () => {
    const here = await computer(GREENWICH);
    let open = true;
    const follow = await geoclueLocation(here.address).follow(
      () => undefined,
      () => open,
    );
    expect(follow?.position).toEqual(GREENWICH);
    open = false;
    await expect.poll(() => inUse(here), { timeout: 5_000 }).toBe("(<false>,)");
  }, 20_000);

  it("gives nothing where the service has no position, and lets it go", async () => {
    const here = await computer();
    const follow = await geoclueLocation(here.address).follow(
      () => undefined,
      () => true,
    );
    expect(follow).toBeUndefined();
    expect(inUse(here)).toBe("(<false>,)");
  }, 30_000);

  it("gives nothing at once where GeoClue is not on the bus", async () => {
    const here = await computer(GREENWICH, false);
    await expect(
      geoclueLocation(here.address).follow(
        () => undefined,
        () => true,
      ),
    ).resolves.toBeUndefined();
    // Under the ten seconds a follow waits for a first position, which a computer with no GeoClue must not cost the page.
  }, 5_000);
});
