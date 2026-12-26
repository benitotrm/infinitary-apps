# Journeys started inside a Wayland desktop

Repo rule: a journey's app draws on the X screen `DISPLAY` names wherever its run starts,
since the hermetic environment leaves out `XDG_SESSION_TYPE` and `WAYLAND_DISPLAY` (`hermeticEnv` in `tests/e2e/launch.ts`).

Electron 43 picks Wayland from `XDG_SESSION_TYPE` alone, whatever `DISPLAY` names,
and then finds the desktop's compositor in `XDG_RUNTIME_DIR` with no `WAYLAND_DISPLAY` at all.
A run started from a shell inside a Wayland desktop session carries `XDG_SESSION_TYPE=wayland`,
even a crewmate's shell whose `DISPLAY` names the app's own Xvfb.
Without the rule, such a run would open every window on that desktop, locked or not,
and draw the task browser's pages offscreen as on Wayland (`docs/task-browser.md`, "The page itself"),
where `task-browser-actions.spec.ts` fails waiting for the hidden page to slow to one frame a second.
The CI runner's environment has neither variable, so its journeys draw on its Xvfb either way ("The Linux source desktop" in `docs/testing.md`).

`tests/e2e-launch.test.ts` holds that the hermetic environment drops both variables and keeps `DISPLAY`.
No journey runs under a Wayland compositor itself; `task-browser-offscreen.spec.ts` stands in for the answer that chooses offscreen pages.
