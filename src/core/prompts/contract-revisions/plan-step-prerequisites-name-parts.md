# A plan step's prerequisites name parts, never other steps

An outside report (#2658) found that a crewmate's `emit_card` help said a step's prerequisites may name "a plan card's part or step ids", while the host refuses a plan card whose step names another step of the card, since a step waits on other tasks, never on another step of its card (#2245).
The maintainers answered that the change that fits is the help, which this revision brings in line with what the host takes.

What a crewmate is now told:

- `emit_card`'s `required_actions` and `infinitary-card-axi emit`'s `--required-actions`: prerequisites are "task keys, or a plan card's part ids, [] when none".

Home: `requiredActionsDescription` (`src/core/pi/cardTool.ts`); the first mate's copy already named task keys alone and is unchanged.
A crewmate's fixed context shrinks by about two tokens; the first mate's is unchanged.

## The marked list (`node scripts/served-sentences.ts`)

Crewmate: 2 sentences altered. First mate: 0.

1. Tool `emit_card` · `required_actions`, the obligations sentence: dropped "or step" from "a plan card's part or step ids"; the rest is kept word for word.
2. Command `infinitary-card-axi emit` · `--required-actions`, the same sentence: dropped "or step", as in 1.
