/**
 * A point that reaches the row (`this`, or the element a text node sits in)
 * itself, as its offset from the row's top left: first the middle of each of
 * its text nodes' lines, then its middle, then a grid over its box. A point is
 * covered when what lies there is a control, a frame, a part with a pointer
 * cursor of its own, or one of the marked `parts` the host passes (the elements
 * its last read showed clickable) inside the row, since a click there is that
 * part's. The
 * host adds the offset to where it measures the row, so a row in a frame is
 * placed on the page, not in the frame.
 */
export const ROW_POINT = `function (...parts) {
  const marked = new Set(parts);
  const text = this.nodeType === 3;
  const row = text ? this.parentElement : this;
  const inner = "a,button,input,select,textarea,summary,label,iframe,frame,embed,object,video,audio,[contenteditable],[role=button],[role=link],[role=checkbox],[role=menuitem],[role=tab],[role=switch],[role=radio],[role=option],[role=textbox],[tabindex]:not([tabindex^='-'])";
  const covered = (hit) => {
    for (let el = hit; el && el !== row; el = el.parentElement) {
      if (marked.has(el) || el.matches(inner)) return true;
      const parent = el.parentElement;
      if (parent && getComputedStyle(el).cursor === "pointer" && getComputedStyle(parent).cursor !== "pointer") return true;
    }
    return false;
  };
  // The element's border box, which is the one the host's quads give; a text node has its range.
  const range = document.createRange();
  range.selectNodeContents(this);
  const box = text ? range.getBoundingClientRect() : this.getBoundingClientRect();
  const points = [];
  const walker = document.createTreeWalker(this, NodeFilter.SHOW_TEXT);
  for (let node = text ? this : walker.nextNode(); node; node = text ? null : walker.nextNode()) {
    const words = document.createRange();
    words.selectNodeContents(node);
    for (const rect of words.getClientRects()) {
      points.push([rect.left + rect.width / 2, rect.top + rect.height / 2]);
    }
  }
  points.push([box.left + box.width / 2, box.top + box.height / 2]);
  for (const fy of [0.25, 0.5, 0.75]) for (const fx of [0.1, 0.3, 0.5, 0.7, 0.9]) {
    points.push([box.left + box.width * fx, box.top + box.height * fy]);
  }
  for (const [x, y] of points) {
    if (x < 0 || y < 0 || x >= innerWidth || y >= innerHeight) continue;
    const hit = document.elementFromPoint(x, y);
    if (hit && row.contains(hit) && !covered(hit)) return { dx: x - box.left, dy: y - box.top };
  }
  return null;
}`;

type DescribedNode = {
  backendNodeId?: number;
  children?: DescribedNode[];
  shadowRoots?: DescribedNode[];
};

/**
 * The call that runs `ROW_POINT` on the row, with the marked parts inside the
 * row (its own document's; a frame's parts belong to another JavaScript world)
 * as its arguments, held in a group the caller releases.
 */
async function rowPointCall(
  sendTo: <T>(method: string, params: Record<string, unknown>, sessionId?: string) => Promise<T>,
  row: { objectId: string; node: number },
  marked: readonly number[] = [],
  sessionId?: string,
): Promise<Record<string, unknown>> {
  const inside = new Set<number>();
  if (marked.length > 0) {
    const { node } = await sendTo<{ node?: DescribedNode }>(
      "DOM.describeNode",
      { backendNodeId: row.node, depth: -1 },
      sessionId,
    ).catch(() => ({ node: undefined }));
    const walk = (at?: DescribedNode): void => {
      if (at?.backendNodeId !== undefined) inside.add(at.backendNodeId);
      for (const child of [...(at?.children ?? []), ...(at?.shadowRoots ?? [])]) walk(child);
    };
    walk(node);
  }
  const parts = await Promise.all(
    marked
      .filter((id) => id !== row.node && inside.has(id))
      .map((backendNodeId) =>
        sendTo<{ object?: { objectId?: string } }>(
          "DOM.resolveNode",
          { backendNodeId, objectGroup: ROW_POINT_GROUP },
          sessionId,
        )
          .then((resolved) => resolved.object?.objectId)
          .catch(() => undefined),
      ),
  );
  return {
    objectId: row.objectId,
    functionDeclaration: ROW_POINT,
    arguments: parts.flatMap((part) => (part ? [{ objectId: part }] : [])),
    returnByValue: true,
  };
}

/** The object group the marked parts of one row click are held in. */
const ROW_POINT_GROUP = "row-point";

/** Runs `ROW_POINT` on the row: the point as its offset from the row's box, or null when none reaches the row alone. */
export async function runRowPoint(
  sendTo: <T>(method: string, params: Record<string, unknown>, sessionId?: string) => Promise<T>,
  row: { objectId: string; node: number },
  marked: readonly number[] | undefined,
  sessionId?: string,
): Promise<{ dx: number; dy: number } | null | undefined> {
  const call = await rowPointCall(sendTo, row, marked, sessionId);
  try {
    const answer = await sendTo<{ result?: { value?: { dx: number; dy: number } | null } }>(
      "Runtime.callFunctionOn",
      call,
      sessionId,
    );
    return answer.result?.value;
  } finally {
    await sendTo("Runtime.releaseObjectGroup", { objectGroup: ROW_POINT_GROUP }, sessionId).catch(
      () => undefined,
    );
  }
}
