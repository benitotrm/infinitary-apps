/**
 * A plan step that waits on another step of the same plan card. emit_card's
 * help for a step's prerequisites names "task keys, or a plan card's part or
 * step ids", but a plan card whose step named another of its steps was
 * refused with "must name another existing task". Now the card is taken,
 * the approval files the later step blocked by the earlier step's task, and
 * the later step's card goes up only once the earlier step is done.
 */
import type { RequiredAction } from "@shared/requiredActions";
import { describe, expect, it } from "vitest";
import { fakeCrewTimersEachTest, tick } from "../../../tests/helpers/crewHarness";
import {
  GOOGLE_REPLY,
  GOOGLE_REQUEST,
  GUARD,
  lines,
  plannerWithPlanCard,
  SIGN_IN,
  stepsOf,
  strip,
} from "../../../tests/helpers/planCards";

fakeCrewTimersEachTest();

/** The sign-in waits on the captain's answer to Google, which waits on their request. */
const SIGN_IN_AFTER_REPLY = {
  ...SIGN_IN,
  needs: [
    { on: GOOGLE_REPLY.id },
    { on: GUARD.id, moment: "merged", why: "a release that holds the guard" },
  ],
};

/** The captain's last click in Google's console, once Google has read their answers. */
const PUBLISH_CONSENT = {
  id: "publish-consent",
  target: "Google Cloud",
  title: "Publish the app on Google's consent screen",
  consequence: "Until the app is published, only test users can sign in with Google.",
  whyOnlyYou: "Publishing the app is the project owner's choice in Google Cloud.",
  instructions: [
    "Open the OAuth consent screen in the Google Cloud console.",
    "Press Publish app.",
  ],
  criterion: "The consent screen shows the app as in production.",
  prerequisites: [GOOGLE_REPLY.id],
  completion: { kind: "manual", label: "I published it" },
} satisfies RequiredAction;

type Planner = Awaited<ReturnType<typeof plannerWithPlanCard>>;

const stepTask = (h: Planner, step: RequiredAction) =>
  h.steps().find((row) => row.title === step.title);
const blockersOf = (h: Planner, step: RequiredAction) =>
  h.tasks.graph.blockers(stepTask(h, step)?.id ?? "").map((row) => row.title);
const cardOf = (h: Planner, step: RequiredAction) =>
  h.cardStore.listOpen().find((shown) => shown.taskId === stepTask(h, step)?.id);
const endFirstmateTurn = (h: Planner) =>
  h.supervisor.cards.closeOut({ kind: "firstmate" }, "turn-end");

describe("a plan step that waits on another step of its card", () => {
  it("is filed blocked by that step's task, and asks the captain only once that step is done", async () => {
    const h = await plannerWithPlanCard({
      parts: [GUARD, SIGN_IN_AFTER_REPLY],
      required_actions: [GOOGLE_REQUEST, GOOGLE_REPLY],
    });
    h.supervisor.cardActions.act(h.plan.id, "build");
    await tick();
    const started = h.supervisor.startPlan(h.taskId);
    if ("refused" in started) throw new Error(started.refused);
    expect(blockersOf(h, GOOGLE_REPLY)).toEqual([GOOGLE_REQUEST.title]);
    expect(blockersOf(h, GOOGLE_REQUEST)).toEqual([]);
    // The request is needed through the answer the sign-in needs, so the first mate is not asked about it.
    expect(started.unneeded).toEqual([]);

    endFirstmateTurn(h);
    await h.supervisor.watch.sweepGates(Date.now());
    expect(cardOf(h, GOOGLE_REQUEST)?.title).toBe(GOOGLE_REQUEST.title);
    expect(cardOf(h, GOOGLE_REPLY)).toBeUndefined();
    const reply = stepTask(h, GOOGLE_REPLY);
    expect(
      h.tasks.delivery.completeCaptainAction(
        reply?.id ?? "",
        reply?.delivery?.captainAction?.generation ?? 0,
        "confirmed",
      ),
    ).toBe(false);

    const request = stepTask(h, GOOGLE_REQUEST);
    expect(
      h.tasks.delivery.completeCaptainAction(
        request?.id ?? "",
        request?.delivery?.captainAction?.generation ?? 0,
        "confirmed",
      ),
    ).toBe(true);
    await h.supervisor.watch.sweepGates(Date.now());
    expect(cardOf(h, GOOGLE_REPLY)?.title).toBe(GOOGLE_REPLY.title);
  });

  it("is drawn on the plan card's chart as asking after that step", async () => {
    const h = await plannerWithPlanCard({
      parts: [GUARD, SIGN_IN_AFTER_REPLY],
      required_actions: [GOOGLE_REQUEST, GOOGLE_REPLY],
    });
    expect(lines(strip(h.plan.body))).toContain(
      `Asks you after you finish “${GOOGLE_REQUEST.title}”`,
    );
  });

  it("is named on a plan of steps alone, and filed blocked by that step's task", async () => {
    const h = await plannerWithPlanCard({ required_actions: [GOOGLE_REQUEST, GOOGLE_REPLY] });
    // A plan of steps alone draws no chart; its steps panel says when each step asks.
    expect(lines(h.plan.body)).toContain(`Asks you after you finish “${GOOGLE_REQUEST.title}”`);
    h.supervisor.cardActions.act(h.plan.id, "build");
    await tick();
    expect(stepsOf(h.supervisor.startPlan(h.taskId)).map((row) => row.title)).toEqual([
      GOOGLE_REQUEST.title,
      GOOGLE_REPLY.title,
    ]);
    expect(blockersOf(h, GOOGLE_REPLY)).toEqual([GOOGLE_REQUEST.title]);
  });

  it("hands a dropped step's waits to the steps and parts that needed it", async () => {
    const h = await plannerWithPlanCard({
      parts: [GUARD, SIGN_IN_AFTER_REPLY],
      required_actions: [GOOGLE_REQUEST, GOOGLE_REPLY, PUBLISH_CONSENT],
    });
    h.supervisor.cardActions.act(h.plan.id, "build");
    await tick();
    const started = h.supervisor.startPlan(h.taskId, {
      changes: [{ id: GOOGLE_REPLY.id, drop: true }],
    });
    if ("refused" in started) throw new Error(started.refused);
    expect(stepTask(h, GOOGLE_REPLY)).toBeUndefined();
    expect(blockersOf(h, PUBLISH_CONSENT)).toEqual([GOOGLE_REQUEST.title]);
    const signIn = h.tasks.list().find((row) => row.title === SIGN_IN.title);
    expect(h.tasks.graph.blockers(signIn?.id ?? "").map((row) => row.title)).toContain(
      GOOGLE_REQUEST.title,
    );
  });

  it("is refused when steps wait on each other or on themselves", async () => {
    const h = await plannerWithPlanCard();
    await expect(
      h.planCard({
        required_actions: [{ ...GOOGLE_REQUEST, prerequisites: [GOOGLE_REPLY.id] }, GOOGLE_REPLY],
      }),
    ).rejects.toThrow("the needs form a cycle: google-request -> google-reply -> google-request");
    await expect(
      h.planCard({ required_actions: [{ ...GOOGLE_REPLY, prerequisites: [GOOGLE_REPLY.id] }] }),
    ).rejects.toThrow("step google-reply needs itself.");
  });

  it("is refused when marked now, and a kept step waits on the task of one filed now", async () => {
    const h = await plannerWithPlanCard();
    await expect(
      h.planCard({ required_actions: [GOOGLE_REQUEST, { ...GOOGLE_REPLY, now: true }] }),
    ).rejects.toThrow(
      "step google-reply carries now but waits on step google-request of this card",
    );

    await h.planCard({
      parts: [GUARD, SIGN_IN_AFTER_REPLY],
      required_actions: [{ ...GOOGLE_REQUEST, now: true }, GOOGLE_REPLY],
    });
    await tick();
    const request = stepTask(h, GOOGLE_REQUEST);
    if (!request) throw new Error("the step marked now was not filed");
    h.supervisor.cardActions.act(h.plan.id, "build");
    await tick();
    expect(stepsOf(h.supervisor.startPlan(h.taskId)).map((row) => row.title)).toEqual([
      GOOGLE_REPLY.title,
    ]);
    expect(blockersOf(h, GOOGLE_REPLY)).toEqual([GOOGLE_REQUEST.title]);
  });
});
