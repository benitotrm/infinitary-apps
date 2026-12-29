import { describe, expect, it } from "vitest";
import type { BrowserNode } from "./outline";
import {
  applyClickable,
  applyMarks,
  applyScreen,
  applyTextLayout,
  clickableFromSnapshot,
  clickableKinds,
  fullPageClip,
  isPageNoise,
  marksFromSnapshot,
  screenFromSnapshot,
} from "./reading";

const strings = [
  "time",
  "datetime",
  "2026-10-08T21:52:52Z",
  "title",
  "Oct 8, 2026, 2:52 PM PDT",
  "div",
];

describe("marks read off a page", () => {
  it("reads a time element's datetime and a title tooltip, and ignores the rest", () => {
    const marks = marksFromSnapshot({
      strings,
      documents: [
        {
          nodes: {
            nodeName: [0, 5],
            backendNodeId: [40, 41],
            attributes: [
              [1, 2, 3, 4],
              [3, 4],
            ],
          },
        },
      ],
    });
    expect(marks.get(40)).toEqual({
      datetime: "2026-10-08T21:52:52Z",
      title: "Oct 8, 2026, 2:52 PM PDT",
    });
    expect(marks.get(41)).toEqual({ title: "Oct 8, 2026, 2:52 PM PDT" });
    expect(marks.has(99)).toBe(false);
  });

  it("copies a time onto the text inside it, which is what the outline names", () => {
    const marks = marksFromSnapshot({
      strings: ["time", "datetime", "2026-10-08T21:52:52Z", "#text"],
      documents: [
        {
          nodes: {
            nodeName: [0, 3],
            backendNodeId: [40, 80],
            attributes: [[1, 2], []],
            parentIndex: [-1, 0],
          },
        },
      ],
    });
    expect(marks.get(80)).toEqual({ datetime: "2026-10-08T21:52:52Z" });
  });

  it("copies those marks onto the accessibility node they belong to", () => {
    const nodes: BrowserNode[] = [
      {
        id: "1",
        role: "StaticText",
        name: "2 hours ago",
        ignored: false,
        childIds: [],
        target: 40,
        properties: {},
      },
    ];
    const marked = applyMarks(nodes, new Map([[40, { datetime: "2026-10-08T21:52:52Z" }]]));
    expect(marked[0]?.properties.datetime).toBe("2026-10-08T21:52:52Z");
    expect(nodes[0]?.properties.datetime).toBeUndefined();
  });
});

describe("a whole-page picture", () => {
  it("is at least as wide as the window, so the scrollbar is not left out", () => {
    expect(
      fullPageClip({ width: 1280, height: 800 }, { width: 1265, height: 2400 }, 8_000),
    ).toEqual({
      width: 1280,
      height: 2400,
    });
    expect(
      fullPageClip({ width: 1280, height: 800 }, { width: 2000, height: 9_000 }, 8_000),
    ).toEqual({
      width: 2000,
      height: 8_000,
    });
  });
});

describe("a page error that says nothing about the page", () => {
  it("leaves out a signed-out navigation payload 404, and keeps a real error", () => {
    expect(
      isPageNoise(
        "Failed to load resource: the server responded with a status of 404 () (https://github.com/_global-navigation/payloads.json)",
      ),
    ).toBe(true);
    expect(isPageNoise("TypeError: x is undefined")).toBe(false);
    expect(isPageNoise("Failed to load resource: 404 (https://example.com/missing)")).toBe(false);
  });
});

describe("which elements the window shows", () => {
  const viewport = { width: 1280, height: 800 };
  // Four laid-out elements on a page scrolled 1,000 pixels down; a fifth is not laid out.
  const snapshot = {
    documents: [
      {
        nodes: { backendNodeId: [10, 11, 12, 13, 14] },
        layout: {
          nodeIndex: [0, 1, 2, 3],
          bounds: [
            [0, 0, 1280, 3000],
            [8, 200, 600, 40],
            [8, 1200, 600, 40],
            [8, 1900, 600, 40],
          ],
        },
        scrollOffsetY: 1000,
      },
      // A frame's own document is not read.
      { nodes: { backendNodeId: [20] }, layout: { nodeIndex: [0], bounds: [[0, 0, 10, 10]] } },
    ],
  };

  it("reads an element on screen when its box meets the window once the scroll is taken off", () => {
    const screen = screenFromSnapshot(snapshot, viewport);
    expect([...screen.onScreen].sort()).toEqual([10, 12]);
    expect([...screen.laidOut].sort()).toEqual([10, 11, 12, 13]);
  });

  it("marks only the nodes the page lays out, leaving the rest to their parent", () => {
    const node = (target: number): BrowserNode => ({
      id: String(target),
      role: "StaticText",
      name: "",
      ignored: false,
      childIds: [],
      properties: {},
      target,
    });
    const marked = applyScreen(
      [node(11), node(12), node(14)],
      screenFromSnapshot(snapshot, viewport),
    );
    expect(marked.map((each) => each.onScreen)).toEqual([false, true, undefined]);
    expect(applyScreen([node(11)], screenFromSnapshot({}, viewport))[0]?.onScreen).toBeUndefined();
  });

  it("gives each element the window shows its box from the window's top left, for Point at", () => {
    const screen = screenFromSnapshot(snapshot, viewport);
    expect(screen.boxes?.get(12)).toEqual({ x: 8, y: 200, width: 600, height: 40 });
    expect(screen.boxes?.has(11)).toBe(false);
    expect(screen.boxes?.has(13)).toBe(false);
    const [shown, above] = applyScreen(
      [
        {
          id: "12",
          role: "link",
          name: "",
          ignored: false,
          childIds: [],
          properties: {},
          target: 12,
        },
        {
          id: "11",
          role: "link",
          name: "",
          ignored: false,
          childIds: [],
          properties: {},
          target: 11,
        },
      ],
      screen,
    );
    expect(shown?.box).toEqual({ x: 8, y: 200, width: 600, height: 40 });
    expect(above?.box).toBeUndefined();
  });
});

describe("where a page lays its text out", () => {
  // Read off the app's own browser: two texts in divs under a 3,000 pixel gap,
  // two side by side in inline boxes, and one in a frame. INF-17633: a key
  // shown there must not read as joined to its label, nor half a key as whole.
  const snapshot = {
    documents: [
      {
        nodes: { backendNodeId: [94, 95, 103, 104] },
        layout: {
          nodeIndex: [0, 1, 2, 3],
          bounds: [
            [8, 3267.40625, 58.359375, 18],
            [8, 3285.40625, 48.59375, 18],
            [8, 3357.40625, 39.984375, 18],
            [47.984375, 3357.40625, 41.546875, 18],
          ],
        },
      },
      {
        nodes: { backendNodeId: [124] },
        layout: { nodeIndex: [0], bounds: [[8, 26, 40.890625, 18]] },
      },
    ],
  };
  const text = (target: number): BrowserNode => ({
    id: String(target),
    role: "StaticText",
    name: "",
    ignored: false,
    childIds: [],
    properties: {},
    target,
  });

  it("gives text below the window and in a frame its place, and a text it lays out nowhere none", () => {
    const placed = applyTextLayout([95, 104, 124, 7].map(text), snapshot);
    expect(placed.map((one) => one.layout)).toEqual([
      { x: 8, y: 3285.40625, width: 48.59375, height: 18 },
      { x: 47.984375, y: 3357.40625, width: 41.546875, height: 18 },
      { x: 8, y: 26, width: 40.890625, height: 18 },
      undefined,
    ]);
  });
});

describe("an element the page makes clickable without a role", () => {
  // A hand-made snapshot in the shape Chromium's gives: a row Chrome reports as
  // listening (isClickable), and a row whose pointer cursor its child inherits.
  const strings = ["div", "span", "pointer", "auto"];
  const snapshot = {
    strings,
    documents: [
      {
        nodes: {
          backendNodeId: [10, 11, 12, 13, 14],
          parentIndex: [-1, 0, 1, 0, 3],
          isClickable: { index: [3] },
        },
        layout: {
          nodeIndex: [0, 1, 2, 3, 4],
          styles: [
            [-1, -1, -1, -1, 3],
            [-1, -1, -1, -1, 2],
            [-1, -1, -1, -1, 2],
            [-1, -1, -1, -1, 3],
            [-1, -1, -1, -1, 3],
          ],
        },
      },
    ],
  };

  it("names the row with its own cursor or listener, not each child that inherits the cursor", () => {
    expect([...clickableFromSnapshot(snapshot)].sort()).toEqual([11, 13]);
  });

  // A comment on pull request 2171: a `span` with only a pointer cursor is not in Chrome's tree.
  it("moves the mark of an element the tree leaves out to the nearest ones beneath it", () => {
    const inTree = new Set([10, 12, 13, 14]);
    expect([...clickableFromSnapshot(snapshot, inTree)].sort()).toEqual([12, 13]);
  });

  // Real Chrome marks the text inside a contenteditable as clickable too.
  it("gives a text node no mark of its own when its element is in the tree", () => {
    const editable = {
      strings: ["div", "#text"],
      documents: [
        {
          nodes: {
            backendNodeId: [10, 11],
            parentIndex: [-1, 0],
            nodeName: [0, 1],
            isClickable: { index: [1] },
          },
          layout: {
            nodeIndex: [0, 1],
            styles: [
              [-1, -1, -1, -1, -1],
              [-1, -1, -1, -1, -1],
            ],
          },
        },
      ],
    };
    expect([...clickableFromSnapshot(editable, new Set([10, 11]))]).toEqual([]);
  });
  it("marks the accessibility node the row belongs to", () => {
    const row: BrowserNode = {
      id: "1",
      role: "generic",
      name: "",
      ignored: false,
      childIds: [],
      target: 11,
      properties: {},
    };
    const [marked] = applyClickable([row], clickableFromSnapshot(snapshot));
    expect(marked?.properties.clickable).toBe(true);
    expect(row.properties.clickable).toBeUndefined();
  });
});

describe("a label the page marks clickable", () => {
  // A comment on issue 2065. Chromium marks each label whose field is enabled.
  // A field counts as drawn when its box has a size inside the page and its
  // visibility is visible. Nodes (backend ids 20 to 35):
  //   body 20
  //   label 21 around a file field 22 the page does not lay out (display: none)
  //   field 23 id=email, drawn; label 24 for=email, after it
  //   label 25 around a drawn field 26
  //   label 27 for=gone, naming a field 28 the page does not lay out
  //   label 29 around field 30 with visibility: hidden
  //   label 31 around field 32 with a box of no size
  //   label 33 around field 34 moved off the page at left -9999px
  //   label 35 around field 36 whose box is 0.1 px each way, as a file field is often hidden
  const strings = [
    "body",
    "label",
    "input",
    "for",
    "email",
    "id",
    "type",
    "file",
    "gone",
    "visible",
    "hidden",
  ];
  const names = [0, 1, 2, 2, 1, 1, 2, 1, 2, 1, 2, 1, 2, 1, 2, 1, 2];
  const parents = [-1, 0, 1, 0, 0, 0, 5, 0, 0, 0, 9, 0, 11, 0, 13, 0, 15];
  const attributes: number[][] = [
    [],
    [],
    [6, 7],
    [5, 4],
    [3, 4],
    [],
    [],
    [3, 8],
    [5, 8],
    [],
    [],
    [],
    [],
    [],
    [],
    [],
    [],
  ];
  const drawn = [0, 1, 3, 4, 5, 6, 7, 9, 10, 11, 12, 13, 14, 15, 16];
  const box = (id: number) =>
    id === 0
      ? [0, 0, 800, 600]
      : id === 12
        ? [10, 10, 0, 0]
        : id === 16
          ? [10, 10, 0.1, 0.1]
          : id === 14
            ? [-9999, 10, 100, 20]
            : [10, 10, 100, 20];
  const snapshot = {
    strings,
    documents: [
      {
        nodes: {
          nodeName: names,
          backendNodeId: names.map((_, at) => 20 + at),
          parentIndex: parents,
          attributes,
          isClickable: { index: [1, 4, 5, 7, 9, 11, 13, 15] },
        },
        layout: {
          nodeIndex: drawn,
          bounds: drawn.map(box),
          styles: drawn.map((at) => [at === 10 ? 10 : 9]),
        },
      },
    ],
  };

  it("drops the mark of a label whose field the page draws, whether it wraps it or names it by for", () => {
    const marked = clickableFromSnapshot(snapshot);
    expect(marked.has(24)).toBe(false);
    expect(marked.has(25)).toBe(false);
  });

  it("keeps the mark of a label around a file field the page does not lay out", () => {
    expect(clickableFromSnapshot(snapshot).has(21)).toBe(true);
  });

  it("keeps the mark of a label whose for names a field the page does not lay out", () => {
    expect(clickableFromSnapshot(snapshot).has(27)).toBe(true);
  });

  it("keeps the mark of a label whose field is visibility hidden, has no size, is a fraction of a pixel or sits off the page", () => {
    const marked = clickableFromSnapshot(snapshot);
    expect([29, 31, 33, 35].map((id) => marked.has(id))).toEqual([true, true, true, true]);
  });
});

// Cases from a comment on pull request 2171.
describe("an element that is not a row though the page marks it", () => {
  // Nodes (backend ids 40 to 46), in a page 800 by 2000:
  //   html 40, body 41 (pointer cursor), div#root 42 filling 90% of the page and listening,
  //   a card 43 that only listens, a card 44 with a pointer cursor and pointer-events none,
  //   a card 45 with a pointer cursor, and a span 46 inside 44 that takes clicks again.
  const strings = ["html", "body", "div", "pointer", "auto", "none", "default"];
  const names = [0, 1, 2, 2, 2, 2, 2];
  const box = (x: number, y: number, width: number, height: number) => [x, y, width, height];
  const snapshot = {
    strings,
    documents: [
      {
        nodes: {
          nodeName: names,
          backendNodeId: [40, 41, 42, 43, 44, 45, 46],
          parentIndex: [-1, 0, 1, 2, 2, 2, 4],
          isClickable: { index: [2, 3] },
        },
        layout: {
          nodeIndex: [0, 1, 2, 3, 4, 5, 6],
          bounds: [
            box(0, 0, 800, 2000),
            box(0, 0, 800, 2000),
            box(0, 0, 800, 1800),
            box(10, 10, 300, 80),
            box(10, 100, 300, 80),
            box(10, 200, 300, 80),
            box(20, 110, 50, 20),
          ],
          styles: [
            [-1, -1, -1, -1, 4, 4],
            [-1, -1, -1, -1, 3, 4],
            [-1, -1, -1, -1, 3, 4],
            [-1, -1, -1, -1, 4, 4],
            [-1, -1, -1, -1, 3, 5],
            [-1, -1, -1, -1, 3, 4],
            [-1, -1, -1, -1, 3, 4],
          ],
        },
      },
    ],
  };

  it("gives no mark to the root, the body or an element that fills most of the page, though it listens", () => {
    const marked = clickableFromSnapshot(snapshot);
    expect([40, 41, 42].map((id) => marked.has(id))).toEqual([false, false, false]);
  });

  it("marks a card with its own pointer cursor, and a card that only listens as a listener", () => {
    const kinds = clickableKinds(snapshot);
    expect(kinds.get(43)).toBe("listener");
    expect(kinds.get(45)).toBe("pointer");
  });

  it("gives no mark to an element with pointer-events none, which a click passes through", () => {
    const marked = clickableFromSnapshot(snapshot);
    expect(marked.has(44)).toBe(false);
    expect(marked.has(46)).toBe(true);
  });

  it("tells the outline which marked nodes only listen", () => {
    const [card] = applyClickable(
      [
        {
          id: "1",
          role: "generic",
          name: "",
          ignored: false,
          childIds: [],
          properties: {},
          target: 43,
        },
      ],
      clickableKinds(snapshot),
    );
    expect(card?.properties).toEqual({ clickable: true, listenOnly: true });
  });
});
