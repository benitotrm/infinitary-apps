import { describe, expect, it, vi } from "vitest";
import { HEAD, MERGED, onGitHub, openPull } from "../../../tests/helpers/mergeReviewsHarness";
import type { ForgeCheckState, ForgeReadiness, ForgeRuleset } from "../forge";

// A default branch held by two rule sets: one asks for an approval, which
// the sign-in may skip, and one asks for a required check, which no one may
// skip; a third only guards deleting the repository. The merge past the
// rules skips the approval alone once that check has passed.
describe("a merge past the rules beside a rule set the sign-in may not skip", () => {
  const GATE = "Reliable test suite (blocking)";
  const REVIEWS: ForgeRuleset = {
    id: 11,
    name: "reviews",
    bypass: "always",
    rules: ["deletion", "non_fast_forward", "pull_request"],
  };
  const REPO: ForgeRuleset = {
    id: 10,
    name: "protect repo",
    bypass: "never",
    rules: ["repository_delete"],
  };
  const checksSet = (over: Partial<ForgeRuleset> = {}): ForgeRuleset => ({
    id: 12,
    name: "main",
    bypass: "never",
    rules: ["required_status_checks"],
    requiredChecks: { contexts: [GATE], strict: false },
    ...over,
  });
  const REFUSED = "Merge review refused: GitHub says your sign-in may not skip the rule set main.";
  // What the refusal adds, by docs/principles.md, "A refusal carries what passes".
  const CHECK_WAITS = `The rule set main passes once its required check ${GATE} passes at this version.`;
  const BEHIND = "The rule set main passes once the branch is brought up to date with main.";

  async function held(
    main: ForgeRuleset,
    checks: {
      names?: string[];
      states?: ForgeCheckState[];
      readiness?: ForgeReadiness;
      /** The commits of the base the head lacks, as GitHub's comparison counts them. */
      behind?: number;
    } = {},
  ) {
    const at = await onGitHub();
    at.host.pull = openPull({ readiness: checks.readiness ?? "blocked" });
    at.host.rules = [REPO, REVIEWS, main];
    at.forge.names = checks.names ?? [GATE, "lint"];
    at.forge.states = checks.states ?? ["success", "success"];
    const behindBase = vi.fn(async (_base: string, _headSha: string) => checks.behind ?? 0);
    Object.assign(at.forge, { behindBase });
    return { ...at, behindBase };
  }
  const upToDate = checksSet({ requiredChecks: { contexts: [GATE], strict: true } });

  it("prepares it once every check that rule set requires has passed, naming only what it skips", async () => {
    const { service, task, reviews, skipInput } = await held(checksSet());
    const answer = await service.checkTool.checkForCrew(task.id, skipInput());
    expect(answer.split("\n")).toContain(
      "It may skip these rules, each of which GitHub says your sign-in may skip: a review before merging (reviews).",
    );
    expect(reviews().find((review) => review.skips)?.skips).toEqual({
      rules: [{ ruleset: "reviews", rule: "a review before merging" }],
      failedChecks: [],
    });
  });

  it("names only the rule sets it skips beside one the sign-in is exempt from", async () => {
    const { service, task, host, reviews, skipInput } = await held(checksSet());
    host.rules = [
      REPO,
      REVIEWS,
      checksSet(),
      { id: 13, name: "org reviews", bypass: "exempt", rules: ["pull_request"] },
    ];
    await service.checkTool.checkForCrew(task.id, skipInput());
    expect(reviews().find((review) => review.skips)?.skips).toEqual({
      rules: [{ ruleset: "reviews", rule: "a review before merging" }],
      failedChecks: [],
      exempt: ["org reviews"],
    });
  });

  it("takes a skipped or neutral required check as passed, as GitHub does", async () => {
    for (const state of ["skipped", "neutral"] as const) {
      const { service, task, skipInput } = await held(checksSet(), {
        states: [state, "success"],
      });
      expect(await service.checkTool.checkForCrew(task.id, skipInput())).not.toContain(
        "Merge review refused",
      );
    }
  });

  it("needs no skip right on a rule set whose right GitHub did not say, once its check passed", async () => {
    const { service, task, skipInput } = await held(checksSet({ bypass: null }));
    expect(await service.checkTool.checkForCrew(task.id, skipInput())).not.toContain(
      "Merge review refused",
    );
  });

  // #1621: GitHub reads a pull request awaiting an approval as `blocked` even
  // when it is also behind, so the base is compared directly.
  it("prepares it under a rule asking for an up-to-date branch once the head holds its base", async () => {
    const { service, task, behindBase, skipInput } = await held(upToDate);
    expect(await service.checkTool.checkForCrew(task.id, skipInput())).not.toContain(
      "Merge review refused",
    );
    expect(behindBase).toHaveBeenCalledWith("main", HEAD);
  });

  it("sends it on the captain's click, reading that rule set again", async () => {
    const { service, task, host, prepareSkip, putInSkippingRules } = await held(checksSet());
    const review = await prepareSkip();
    host.send = { status: "merged", sha: MERGED };
    expect(await service.reviews.mergeReview(task.id, review.id)).toEqual({
      ok: true,
      text: "Merged #23 on GitHub, skipping the branch rules.",
      line: "Merged #23 on GitHub, skipping the branch rules",
      lineSaid: { m: "mergedChangeSkippingRules", a: { change: "#23", place: "GitHub" } },
      receipt: { head: HEAD, sha: MERGED },
    });
    expect(putInSkippingRules).toHaveBeenCalledTimes(1);
  });

  it("sends nothing when that rule set's required check fails after the review", async () => {
    const { service, task, forge, prepareSkip, putInSkippingRules } = await held(checksSet());
    const review = await prepareSkip();
    forge.states = ["failure", "success"];
    expect(await service.reviews.mergeReview(task.id, review.id)).toEqual({
      ok: false,
      text: `Cannot merge: GitHub says your sign-in may not skip the rule set main. ${CHECK_WAITS}`,
      stop: "protected",
    });
    expect(putInSkippingRules).not.toHaveBeenCalled();
  });

  it.each([
    [
      "its required check failed",
      checksSet(),
      { states: ["failure", "success"] as ForgeCheckState[] },
      ` ${CHECK_WAITS}`,
    ],
    [
      "its required check never ran",
      checksSet(),
      { names: ["lint"], states: ["success"] as ForgeCheckState[] },
      ` ${CHECK_WAITS}`,
    ],
    [
      "one run of its required check failed",
      checksSet(),
      { names: [GATE, GATE], states: ["success", "failure"] as ForgeCheckState[] },
      ` ${CHECK_WAITS}`,
    ],
    [
      "it asks for an up-to-date branch and the branch is behind",
      upToDate,
      { readiness: "behind" as const },
      ` ${BEHIND}`,
    ],
    [
      "it asks for an up-to-date branch and GitHub reads the branch blocked while it is behind",
      upToDate,
      { behind: 3 },
      ` ${BEHIND}`,
    ],
    [
      "GitHub did not name the checks it requires",
      { id: 12, name: "main", bypass: "never", rules: ["required_status_checks"] } as ForgeRuleset,
      {},
      "",
    ],
    [
      "it also asks for an approval",
      checksSet({ rules: ["required_status_checks", "pull_request"] }),
      {},
      " The rule set main also asks for a review before merging, which the app cannot show met.",
    ],
  ])(
    "refuses, saying what would pass it and storing nothing, while %s",
    async (_, main, checks, passes) => {
      const { service, task, reviews, skipInput } = await held(main, checks);
      expect(await service.checkTool.checkForCrew(task.id, skipInput())).toBe(
        `${REFUSED}${passes}`,
      );
      expect(reviews().some((review) => review.skips)).toBe(false);
    },
  );

  it("refuses as a hold outside the rule sets when only met rule sets remain and GitHub still holds it", async () => {
    const { service, task, host, skipInput } = await held(checksSet());
    host.rules = [REPO, checksSet()];
    expect(await service.checkTool.checkForCrew(task.id, skipInput())).toBe(
      "Merge review refused: GitHub holds it by a rule outside its rule sets, such as classic branch protection, which the app cannot skip.",
    );
  });
});
