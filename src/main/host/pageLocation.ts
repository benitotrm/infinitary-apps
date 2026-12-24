import { hostPlatform } from "@core/platform";
import {
  type ComputerLocation,
  type ComputerPosition,
  geoclueLocation,
  type LocationFollow,
  locationBusAddress,
} from "./linuxGeoclue";

/**
 * The computer's location service a page's allowed location request reads
 * (docs/task-browser.md, "A site's asks"): GeoClue on Linux, where neither
 * engine reads it; none on Windows and macOS, where both engines already
 * read the system's own location service, so the page gets theirs.
 */
export function computerLocation(
  env: Readonly<Record<string, string | undefined>>,
  packaged: boolean,
): ComputerLocation | undefined {
  if (hostPlatform() !== "linux") return undefined;
  const address = locationBusAddress(env, packaged);
  return address ? geoclueLocation(address) : undefined;
}

/** What a page's own protocol connection takes: the commands it is sent, and whether the page is still there. */
type LocatedPage = {
  sendTo: (method: string, params?: Record<string, unknown>) => Promise<unknown>;
  alive: () => boolean;
};

/**
 * One page's share of the computer's position: started by the first
 * location request the captain's yes lets run, it sets the page's location
 * override to the service's position before that request reaches the
 * engine, and moves it with each new one, so a watch follows the computer.
 * Return control ends it (`stop`) and clears the override; a page the
 * service gives nothing is left to the engine's own location until then, and
 * is not asked again, so a site that retries does not wait on the service
 * each time.
 */
export class PageLocation {
  private sharing: Promise<void> | undefined;
  /** The follow a share started, once the service gave its first position. */
  private follow: LocationFollow | undefined;
  private overridden = false;
  /** Counts stops, so a share still starting when one runs ends itself. */
  private stops = 0;

  constructor(
    private readonly page: LocatedPage,
    private readonly location: ComputerLocation | undefined,
  ) {}

  /** Before an allowed location request runs: the page's override holds the computer's position, where the service gives one. */
  async share(): Promise<void> {
    if (!this.location) return;
    this.sharing ??= this.start(this.location, this.stops);
    await this.sharing;
  }

  private async start(location: ComputerLocation, stops: number): Promise<void> {
    const current = () => stops === this.stops && this.page.alive();
    const follow = await location
      .follow((moved) => void this.override(moved, stops), current)
      .catch(() => undefined);
    if (!follow) return;
    if (!current()) {
      await follow.stop().catch(() => undefined);
      return;
    }
    this.follow = follow;
    await this.override(follow.position, stops);
  }

  private async override(position: ComputerPosition, stops: number): Promise<void> {
    if (stops !== this.stops || !this.page.alive()) return;
    this.overridden = true;
    await this.page
      .sendTo("Emulation.setGeolocationOverride", { ...position })
      .catch(() => undefined);
  }

  /**
   * Return control: the follow ends and the page's override goes, so no
   * later request reads the computer's position. It never waits on a share
   * still starting, which the service may hold for seconds and which ends
   * its own follow once it starts.
   */
  async stop(): Promise<void> {
    this.stops += 1;
    this.sharing = undefined;
    const follow = this.follow;
    this.follow = undefined;
    await follow?.stop().catch(() => undefined);
    if (!this.overridden) return;
    this.overridden = false;
    if (this.page.alive())
      await this.page.sendTo("Emulation.clearGeolocationOverride").catch(() => undefined);
  }
}
