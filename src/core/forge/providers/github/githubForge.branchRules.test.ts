import { describe, expect, it } from "vitest";
import { type Route, stub } from "../../../../../tests/helpers/githubForgeStub";

// The rule sets a merge past the branch rules reads (docs/forge.md, "A merge
// past the branch rules"), in the shapes GitHub's `GET /rules/branches/{branch}`
// documents: a rule set no one may skip counts only while a rule of it is
// unmet, so its required checks are read by name.
describe("the rule sets holding a branch", () => {
  const ruleset =
    (id: number, name: string, bypass: string): Route =>
    () => ({
      json: { id, name, current_user_can_bypass: bypass },
    });

  it("keeps each rule set's required checks and whether they need an up-to-date branch", async () => {
    const { forge } = await stub({
      "GET /repos/octo/meter/rules/branches/main": () => ({
        json: [
          { type: "repository_delete", ruleset_id: 3 },
          { type: "deletion", ruleset_id: 4 },
          {
            type: "pull_request",
            ruleset_id: 4,
            parameters: { required_approving_review_count: 1 },
          },
          {
            type: "required_status_checks",
            ruleset_id: 5,
            parameters: {
              strict_required_status_checks_policy: true,
              required_status_checks: [
                { context: "Reliable test suite (blocking)", integration_id: 15368 },
                { context: "lint" },
              ],
            },
          },
        ],
      }),
      "GET /repos/octo/meter/rulesets/3": ruleset(3, "Block repo delete", "never"),
      "GET /repos/octo/meter/rulesets/4": ruleset(4, "Approvals", "always"),
      "GET /repos/octo/meter/rulesets/5": ruleset(5, "main", "never"),
    });
    expect(await forge.branchRules("main")).toEqual([
      { id: 3, name: "Block repo delete", bypass: "never", rules: ["repository_delete"] },
      { id: 4, name: "Approvals", bypass: "always", rules: ["deletion", "pull_request"] },
      {
        id: 5,
        name: "main",
        bypass: "never",
        rules: ["required_status_checks"],
        requiredChecks: { contexts: ["Reliable test suite (blocking)", "lint"], strict: true },
      },
    ]);
  });

  it("names no required checks for a rule GitHub did not name each check of", async () => {
    const { forge } = await stub({
      "GET /repos/octo/meter/rules/branches/main": () => ({
        json: [
          { type: "required_status_checks", ruleset_id: 5 },
          {
            type: "required_status_checks",
            ruleset_id: 6,
            parameters: { required_status_checks: [{ context: "lint" }, { integration_id: 1 }] },
          },
        ],
      }),
      "GET /repos/octo/meter/rulesets/5": ruleset(5, "main", "never"),
      "GET /repos/octo/meter/rulesets/6": ruleset(6, "checks", "never"),
    });
    const sets = await forge.branchRules("main");
    expect(sets.map((set) => set.requiredChecks)).toEqual([undefined, undefined]);
  });
});

// #1621: a pull request awaiting an approval reads `blocked`, not `behind`, so
// a rule asking for an up-to-date branch is read from the base.
describe("how far a pull request's head is behind its base", () => {
  it("reads GitHub's count of the base's commits the head lacks", async () => {
    const head = "472e689d5d17234777c07fee7673484c052056ff";
    // GitHub's answer comparing main with an open pull request's head that diverged from it.
    const { forge } = await stub({
      [`GET /repos/octo/meter/compare/main...${head}`]: () => ({
        json: { status: "diverged", ahead_by: 12, behind_by: 193, total_commits: 12 },
      }),
    });
    expect(await forge.behindBase("main", head)).toBe(193);
  });
});
