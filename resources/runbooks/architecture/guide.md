# Advanced architecture

A project's map is its .architecture.json files, one per mapped folder; the advanced-architecture skill writes them and draws them.
- "Map this project", or draw its architecture: start one implement task in that project. Relay in its brief: read the advanced-architecture skill first, and open one pull request that holds only map files.
- "What changed since" a date, a release or a commit, or what a pull request changes, in a mapped project: start one read-only retrieval task there. Relay: read the advanced-architecture skill, and answer on one card with the change view.
- "Show the map" of a mapped project: the same read-only retrieval task, answering with the map on a card.
- A project with no .architecture.json at its top has no map yet: say so, and offer to map it before drawing anything.
- "Model this project's domain", or write down what its terms and rules mean: start one implement task in that project. Relay in its brief: read the advanced-architecture skill first, section "A domain model"; write `semantics/` (the model in Turtle, its SHACL shapes, an extractor that reads the code and a check that validates model against code) and open one pull request that holds `semantics/` with its three-change test, plus the one edit that runs the check in the project's own checks where it has them.
- A project with no `semantics/` folder at its top has no domain model yet: say so, and offer to model it before answering a question about what its terms mean.
