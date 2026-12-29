/**
 * A point on the row (`this`) that reaches the row itself: first the middle of
 * each line of its words, then its middle, then a grid over its box. A point is
 * covered when what lies there is a control, a frame or a part with a pointer
 * cursor of its own inside the row, since a click there is that part's.
 */
export const ROW_POINT = `function () {
  const row = this;
  const inner = "a,button,input,select,textarea,summary,label,iframe,frame,embed,object,video,audio,[contenteditable],[role=button],[role=link],[role=checkbox],[role=menuitem],[role=tab],[role=switch],[role=radio],[role=option],[role=textbox],[tabindex]";
  const covered = (hit) => {
    for (let el = hit; el && el !== row; el = el.parentElement) {
      if (el.matches(inner)) return true;
      const parent = el.parentElement;
      if (parent && getComputedStyle(el).cursor === "pointer" && getComputedStyle(parent).cursor !== "pointer") return true;
    }
    return false;
  };
  const points = [];
  const range = document.createRange();
  range.selectNodeContents(row);
  for (const rect of range.getClientRects()) {
    points.push([rect.left + rect.width / 2, rect.top + rect.height / 2]);
  }
  const box = row.getBoundingClientRect();
  points.push([box.left + box.width / 2, box.top + box.height / 2]);
  for (const fy of [0.25, 0.5, 0.75]) for (const fx of [0.1, 0.3, 0.5, 0.7, 0.9]) {
    points.push([box.left + box.width * fx, box.top + box.height * fy]);
  }
  for (const [x, y] of points) {
    if (x < 0 || y < 0 || x >= innerWidth || y >= innerHeight) continue;
    const hit = document.elementFromPoint(x, y);
    if (hit && row.contains(hit) && !covered(hit)) return { x, y };
  }
  return null;
}`;
