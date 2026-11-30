# Advanced architecture

When the project has a .architecture.json at its top, read the advanced-architecture skill before your first edit.
In the same pull request, update every map file your change makes stale: a part, group, link or outside box added, removed, renamed or with a new why, and a state machine's states or moves.
Check each map file you edit against the skill's parts/map.schema.json.
A change that moves nothing on the map, such as a docs or test edit, leaves the map files alone.
A change that moves something on the map adds its change view to the change's story, as the skill's "In a change's story" says: the merge card draws it live and the pull request shows a picture of it.

When the project has a semantics/ folder at its top, it holds a domain model: read the skill's "A domain model" section before your first edit.
In the same pull request, keep the model true to the code: a term your change renames, adds or retires, or a rule it adds or drops, is changed in semantics/ too, and a file or function the model points at that your change moves or renames is repointed there.
Run the project's semantics check before you push, and bring it to passing; never loosen a shape to make it pass.
A change that moves no term and no rule, such as a docs or test edit, leaves semantics/ alone.
