---
name: advanced-architecture
description: Map a project as flat diagrams and show what a change moves on them - the .architecture.json map files, how to find parts, links and state machines, the comparison between two versions, the map part that draws both on a card, and the change view in a change's story; also a project's domain model, the semantics/ folder with its model, shapes, extractor and check. Read before writing or updating map files, before showing a map or what changed, or before writing or keeping a domain model.
---

# Advanced architecture

A map is a project's design as its people talk about it: its parts, the links between them, and the state machines inside them.
The map part draws it flat, one level at a time; a part whose folder has its own map file opens into that map.
A map file holds names, groups, links with their why, and machines, never files, lines or counts: those come from git each time it is drawn, so a map file goes stale only when the design changes.

## Map files

One `.architecture.json` per mapped folder, starting at the project's top; `parts/map.schema.json` beside this guide is the format.
Check every map file you write against it before your pull request.
A worked example, the top of a small online shop:

```json
{
  "name": "Print shop",
  "about": "Sells art prints online and ships them.",
  "groups": [
    { "name": "Storefront", "why": "Runs in the shopper's browser" },
    { "name": "Back office", "why": "Runs on the server" }
  ],
  "parts": [
    { "name": "pages", "path": "web/pages", "about": "What shoppers see", "group": "Storefront" },
    { "name": "cart", "path": "web/cart", "about": "The basket and checkout form", "group": "Storefront" },
    { "name": "api", "path": "server/api", "about": "Answers the browser", "group": "Back office" },
    { "name": "orders", "path": "server/orders", "about": "Takes an order from paid to shipped", "group": "Back office" },
    { "name": "catalog", "path": "server/catalog", "about": "Prints, sizes and prices", "group": "Back office" }
  ],
  "outside": [
    { "name": "card payments", "about": "The payment provider's service" },
    { "name": "database", "about": "Orders and the catalog" }
  ],
  "links": [
    { "from": "pages", "to": "api", "why": "reads the catalog" },
    { "from": "cart", "to": "api", "why": "places an order" },
    { "from": "api", "to": "orders", "why": "starts and looks up orders" },
    { "from": "api", "to": "catalog", "why": "lists prints" },
    { "from": "orders", "to": "card payments", "why": "charges and refunds" },
    { "from": "orders", "to": "database", "why": "keeps orders" },
    { "from": "catalog", "to": "database", "why": "keeps prints" }
  ],
  "machines": [
    {
      "name": "an order",
      "in": "orders",
      "about": "One shopper's purchase",
      "states": ["placed", "paid", "shipped", "refunded"],
      "moves": [
        { "from": "placed", "to": "paid", "why": "the charge clears", "by": "card payments" },
        { "from": "paid", "to": "shipped", "why": "a label is printed", "by": "orders" },
        { "from": "paid", "to": "refunded", "why": "the shopper cancels", "by": "api" }
      ]
    }
  ]
}
```

`server/orders/.architecture.json` would map that folder's own parts the same way, with paths under `server/orders`.

## How to map

1. Read the project's README, its docs and its folder tree, and use the names its people use.
2. A part is a folder whose code has one job and changes together. Its path is that folder from the project's top, never a file.
3. Group parts by what they share, such as where they run or who uses them, and say why. A part is in at most one group.
4. A link goes from the part that uses to the part it uses, with what the use is for in a few words. Read every kind of use, in every language the project has: imports, calls, messages and channels, web addresses, files one writes and another reads. One link per pair; fold many uses into one why.
5. An outside box is what the project reaches and does not own: a service, a database, the system, another program. Give it a path only when it is a folder of this project outside the mapped folder.
6. Keep a level to what one look holds, about twelve boxes. A part too big for that gets its own map file in its folder.
7. Leave `place` out unless the drawn layout reads badly; then give a box's column and row from 0.

## State machines

A state machine is a value that moves through named states by rules: a status field, a phase, a lifecycle, a reducer's modes.
Find them in types and status fields, then read every place that changes the value.
Write a machine into the map file of the folder whose part holds it, with `in` naming that part.
Name its states in the project's words, first state first, and each move with its why and, in `by`, the part or outside box on that map whose code makes it.
When one machine's state starts another, name that machine under `opens`.
Map the machines a person would talk about; skip a flag with two states.

## A comparison

A comparison draws what changed between two versions: a pull request and its base, or now and a date, a release or a commit.
Work it out from git and the code, then give it to the map part as one entry of `compare`:

- Find the older version: a pull request's merge base with its base branch, a release's tag, or for a date `git rev-list -1 --before=<date> <default branch>`.
- `files`: every changed file from `git diff --numstat -M` and `--name-status` between the two, as `[path, "+", added, removed]` for an added file, `"-"` for a removed one and `"~"` for a changed one. A renamed file is one removed and one added; a binary file counts 0 lines.
- `was`: for each folder whose map file differs, that file as it was at the older version (`git show <old>:<folder>/.architecture.json`), or `null` when it had none. Leave out a folder whose map file did not change.
- `names`: for a machine whose states were renamed, each new state's old name, `{ "<machine>": { "<state now>": "<state it was>" } }`. Pairing them is your judgment from the diff.
- `untraced`: the machines you did not trace this time. They show no tags, never "unchanged", and one the newer map file no longer holds is left off instead of shown removed.

A change that moves nothing on the map, such as a docs edit, gets no change view: say so in a sentence instead.

## Drawing it on a card

Copy `parts/map.html` into a card body whole and fill in only its JSON block.
Its last line, `<script data-inf-part="map"></script>`, names the map's code, which the app puts in its place wherever the card is drawn, so keep it exactly as it is.
The block holds:

- `maps`: every map file to draw, keyed by its folder (`""` for the top).
- `counts`: for each part's folder, `{ "files": n, "lines": n }` from `git ls-files` and a line count of those files; boxes are sized from them.
- `compare`: the comparisons, one button each.
- `open`: where the card opens, a part's folder or a machine's name, including one that comparison removed, and which comparison is on.

A card body holds at most 65,536 characters, and the part takes about 2,000 of them; when the data does not fit in the rest, write it as a JSON file and name it in the block, which stays empty: `<script type="application/json" data-map src="map-data.json"></script>`.
Name the file as you name a picture, by its path in your working copy or in your evidence folder; the app keeps a copy of it, at most 8MB, and the map reads it through the card.
If the map part lists problems under the drawing, fix the map files and draw it again before the card goes up.
The reader clicks a box for its links or a pill for its state machine, goes in with a double-click or Enter, goes back with Esc, chooses with the arrows, drags the map, and zooms with the − and + buttons, the +, − and 0 keys, a pinch or ⌘-scroll; a plain scroll scrolls the card past the map.
With a comparison on, the arrows under the drawing, or [ and ], step through each change on the level, and More lists every change and the keys.
Full screen, or F, opens the map live over the app's whole window, at the same place, comparison and choice; there a plain scroll moves the map, a pinch or ⌘-scroll zooms, Backspace goes up a level and Esc closes, and the card's map goes where it was left. Where the app offers no full screen, it opens the drawing whole in the picture viewer instead. On a touch screen the drawing in a card is a fitted picture that one finger scrolls past and a tap opens full screen, where a finger moves the map, two pinch it and a tap chooses.
For a picture of it, put the data itself in the block of `parts/map-page.html` instead, since only a card reads a data file: it is the part in a page with the app's colors, which a bare part has only inside a card.
If your task has a browser, serve its folder on this computer, for example with `python3 -m http.server --bind 127.0.0.1`, open the page in your task's browser, photograph it and look at the picture before using it; then stop the server.

## In a change's story

When your change moves something on the map, its story carries the change view: the merge card draws it live, and the pull request, which cannot run the part, shows a picture of it.

1. Work out the comparison between your branch's head and its merge base as above, labeled `This pull request`.
2. Write the data block as a JSON file in your evidence folder: every map file at your head in `maps`, `counts`, that one entry in `compare`, and `open` at the part your change moves most with `"changes": 0`.
3. Fill `parts/map-page.html` with the same block and photograph it as above.
4. Add one view to the story: `map` names the JSON file, `kind` is `changed` with no `before`, and `after` holds that picture, captured at your head.

The view goes beside the story's other views, or beside `noPicture` when nothing on screen changed.
A story holds one map view, and the whole story, the packed map included, stays under 60,000 characters: when it does not fit, leave out the map files of folders your change does not touch, keeping the top's.

## A domain model

A map says how a project is built. A domain model says what its words mean and which code keeps each promise, so a change that moves the code without the words is caught by a check, not by a reader.
It lives in the project, in a `semantics/` folder at its top, and runs in the project's own checks; this runbook only tells crews when to write and keep it.

### The files

- `model.ttl` (any name): the model in Turtle. Concepts are the terms people use; rules are promises about behavior. Each points at the code that holds it: `implementedBy` a file, `enforcedBy` a file or a function.
- `shapes.ttl`: SHACL shapes the model must satisfy. They type what a pointer may reach (a file, a function, a guard).
- an extractor: a small program that reads the code and writes what exists as Turtle, with the same node names the model points at. Use the project's own language; read with its parser, never by pattern when a parser exists.
- a check: loads the model and the extracted facts together, validates them against the shapes and exits non-zero on a violation. Put it in the project's checks.
- a test that makes three changes on a copy: rename a term, add a rule the code meets, move something the model points at without updating the model. Only the third fails.

### A worked example

A small project that sends invoices. The model, `semantics/model.ttl`:

```turtle
@prefix d:    <https://shop.example/vocab#> .
@prefix skos: <http://www.w3.org/2004/02/skos/core#> .
@prefix rdfs: <http://www.w3.org/2000/01/rdf-schema#> .
@prefix m:    <https://shop.example/model/> .
@base <https://shop.example/src/> .

m:Invoice a d:Concept ;
    skos:prefLabel "Invoice" ;
    rdfs:comment "A bill sent to a customer after an order ships." ;
    d:implementedBy <billing/invoice.py> .

m:RuleNoDoubleSend a d:Rule, d:IdempotentRule ;
    rdfs:comment "An invoice is never sent twice for one order." ;
    d:enforcedBy <billing/invoice.py#already_sent> .
```

The shapes, `semantics/shapes.ttl`:

```turtle
@prefix sh:   <http://www.w3.org/ns/shacl#> .
@prefix xsd:  <http://www.w3.org/2001/XMLSchema#> .
@prefix skos: <http://www.w3.org/2004/02/skos/core#> .
@prefix d:    <https://shop.example/vocab#> .
@prefix f:    <https://shop.example/shapes/> .

f:ConceptShape a sh:NodeShape ;
    sh:targetClass d:Concept ;
    sh:property [ sh:path skos:prefLabel ; sh:minCount 1 ; sh:maxCount 1 ; sh:datatype xsd:string ] ;
    sh:property [ sh:path d:implementedBy ; sh:minCount 1 ; sh:class d:SourceFile ;
                  sh:message "Point each concept at a file that exists." ] .

f:RuleShape a sh:NodeShape ;
    sh:targetClass d:Rule ;
    sh:property [ sh:path d:enforcedBy ; sh:minCount 1 ;
                  sh:or ( [ sh:class d:SourceFile ] [ sh:class d:Function ] ) ;
                  sh:message "Point each rule at a file or function that exists." ] .

f:IdempotentShape a sh:NodeShape ;
    sh:targetClass d:IdempotentRule ;
    sh:property [ sh:path d:enforcedBy ; sh:minCount 1 ; sh:class d:ChecksSent ;
                  sh:message "This rule must rest on a function that reads whether an invoice went out." ] .
```

The extractor writes `<billing/invoice.py> a d:SourceFile .` for each file and `<billing/invoice.py#already_sent> a d:Function, d:ChecksSent .` for each function whose body does what the class says.
A pointer to a name the extractor did not write has no type, so `sh:class` fails: that is how a moved file or a renamed function shows up.

### An extractor and a check, in Python

The same example, `semantics/extract.py`. It reads with the language's own parser and writes the same node names the model points at:

```python
import ast, subprocess, sys
from pathlib import Path

BASE = "https://shop.example/src/"
VOCAB = "https://shop.example/vocab#"

def facts(root):
    out = [f"@prefix d: <{VOCAB}> ."]
    tracked = subprocess.run(["git", "ls-files", "*.py"], cwd=root, check=True,
                             capture_output=True, text=True).stdout.splitlines()
    for rel in sorted(tracked):
        path = Path(root) / rel
        if rel.startswith("semantics/"):
            continue
        out.append(f"<{BASE}{rel}> a d:SourceFile .")
        text = path.read_text(encoding="utf-8")
        for node in ast.parse(text).body:
            if isinstance(node, (ast.FunctionDef, ast.AsyncFunctionDef)):
                classes = ["d:Function"]
                if any(getattr(n, "attr", getattr(n, "id", None)) == "sent_at" for n in ast.walk(node)):
                    classes.append("d:ChecksSent")
                out.append(f"<{BASE}{rel}#{node.name}> a {', '.join(classes)} .")
    return "\n".join(out) + "\n"

if __name__ == "__main__":
    sys.stdout.write(facts(sys.argv[1]))
```

And `semantics/check.py`, which joins the model and the facts, validates them against the shapes with pySHACL and exits 1 on a violation:

```python
import sys
from pathlib import Path

import rdflib
from pyshacl import validate

sys.path.insert(0, str(Path(__file__).resolve().parent))
import extract

root = Path(sys.argv[1] if len(sys.argv) > 1 else ".").resolve()
data = rdflib.Graph()
data.parse(data=extract.facts(root), format="turtle")
data.parse(root / "semantics" / "model.ttl", format="turtle")
shapes = rdflib.Graph().parse(root / "semantics" / "shapes.ttl", format="turtle")
conforms, _, report = validate(data, shacl_graph=shapes, inference="none")
if not conforms:
    print(report)
    sys.exit(1)
print("domain model matches the code")
```

Another language follows the same shape: parse the code with its own parser, write one fact per file, function or guard under the model's node names, and keep the check read-only.
It reads only the files git tracks, so the same commit gives the same facts. The project's checks run `python semantics/check.py` (pySHACL is the one dependency); where the project has no checks, run it by hand and say so in the pull request.

### How to model

1. Read the README, the docs and the code, and take the terms its people use, in their language. Label each concept once.
2. Write a concept only for a term the project talks about, with a sentence and at least one pointer. Write a rule only for a promise that code can be shown to keep, and say it in one sentence.
3. Type what the extractor can see (files, functions, a call, a string a script must hold) and let the shapes require those types. A rule whose pointer cannot be typed is a note, not a rule: leave it out.
4. Name nodes after the code's own paths and names, so renaming code breaks a pointer. Never point at a line number.
5. Keep the extractor read-only and fast; the check must not write or reach the network.
6. Leave out what a check cannot decide: judgment, taste and anything with no pointer.

### Keeping it true

A change that renames, adds or retires a term or rule, or moves or renames a pointed-at file or function, updates `semantics/` in the same pull request and runs the check.
Never loosen a shape, drop a pointer or delete a rule to make the check pass; repoint it, or drop the rule only when the project stopped promising it, and say so in the pull request.
The check catches only a pointer that moves or loses its type; code that adds a promise the model never mentions still passes, so a reviewer reads for that.
A domain model can name the same parts a map does; the two files stay separate and neither is generated from the other.
