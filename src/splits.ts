export type Direction = "row" | "column";
export type Split = string | { id: string; direction: Direction; ratio: number; first: Split; second: Split };
type Bounds = { left: number; top: number; width: number; height: number };
type Divider = Bounds & { id: string; direction: Direction; ratio: number };

export function changeSplit(node: Split, pane: string, replacement: Split | undefined): Split | undefined {
  if (typeof node === "string") return node === pane ? replacement : node;
  const first = changeSplit(node.first, pane, replacement);
  const second = changeSplit(node.second, pane, replacement);
  return first && second ? { ...node, first, second } : first ?? second;
}

export function resizeSplit(node: Split, id: string, ratio: number): Split {
  if (typeof node === "string") return node;
  if (node.id === id) return { ...node, ratio };
  return { ...node, first: resizeSplit(node.first, id, ratio), second: resizeSplit(node.second, id, ratio) };
}

export function splitLayout(root: Split) {
  const panes: Record<string, Bounds> = {};
  const dividers: Divider[] = [];
  function visit(node: Split, bounds: Bounds) {
    if (typeof node === "string") {
      panes[node] = bounds;
      return;
    }
    const { left, top, width, height } = bounds;
    const { id, direction, ratio } = node;
    dividers.push({ ...bounds, id, direction, ratio });
    if (direction === "row") {
      const extent = width * ratio / 100;
      visit(node.first, { ...bounds, width: extent });
      visit(node.second, { ...bounds, left: left + extent, width: width - extent });
    } else {
      const extent = height * ratio / 100;
      visit(node.first, { ...bounds, height: extent });
      visit(node.second, { ...bounds, top: top + extent, height: height - extent });
    }
  }
  visit(root, { left: 0, top: 0, width: 100, height: 100 });
  return { panes, dividers };
}

export function boundsStyle({ left, top, width, height }: Bounds) {
  return { left: left + "%", top: top + "%", width: width + "%", height: height + "%" };
}

export function remapSplit(node: Split, replacements: ReadonlyMap<string, string>): Split {
  if (typeof node === "string") return replacements.get(node) ?? node;
  return { ...node, first: remapSplit(node.first, replacements), second: remapSplit(node.second, replacements) };
}

export function paneStyle(bounds: Bounds) {
  const { left, top, width, height } = bounds;
  const insetLeft = left > 0.001 ? 2 : 0;
  const insetTop = top > 0.001 ? 2 : 0;
  const insetRight = left + width < 99.999 ? 2 : 0;
  const insetBottom = top + height < 99.999 ? 2 : 0;
  return {
    left: `calc(${left}% + ${insetLeft}px)`,
    top: `calc(${top}% + ${insetTop}px)`,
    width: `max(0px, calc(${width}% - ${insetLeft + insetRight}px))`,
    height: `max(0px, calc(${height}% - ${insetTop + insetBottom}px))`,
  };
}
