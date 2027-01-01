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

/** The most marked elements one row click looks through. */
const MARKED_PARTS_LIMIT = 300;

/** The call that runs `ROW_POINT` on the row, with the marked parts it steps past as its arguments. */
export async function rowPointCall(
  sendTo: <T>(method: string, params: Record<string, unknown>, sessionId?: string) => Promise<T>,
  objectId: string,
  marked: readonly number[] = [],
  sessionId?: string,
): Promise<Record<string, unknown>> {
  const parts = await Promise.all(
    marked.slice(0, MARKED_PARTS_LIMIT).map((backendNodeId) =>
      sendTo<{ object?: { objectId?: string } }>("DOM.resolveNode", { backendNodeId }, sessionId)
        .then((resolved) => resolved.object?.objectId)
        .catch(() => undefined),
    ),
  );
  return {
    objectId,
    functionDeclaration: ROW_POINT,
    arguments: parts.flatMap((part) => (part ? [{ objectId: part }] : [])),
    returnByValue: true,
  };
}
