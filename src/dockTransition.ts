export type DockTransitionMode = "collapsed" | "split" | "full";
export type DockTransitionKind = "slide" | "refit" | "none";

export function dockTransitionKind(
  prev: DockTransitionMode,
  next: DockTransitionMode,
  options: { resizerActive?: boolean; reducedMotion?: boolean } = {},
): DockTransitionKind {
  if (prev === next) return "none";
  if (options.resizerActive) return "none";
  const isSplitToggle = (prev === "collapsed" && next === "split") || (prev === "split" && next === "collapsed");
  if (isSplitToggle) return options.reducedMotion ? "refit" : "slide";
  if (prev === "full" && next === "split") return "refit";
  if (prev === "full" && next === "collapsed") return "refit";
  return "none";
}

export function computeDockAnimHeight(dockPx: number, workbenchPx: number): number {
  const maxPx = Math.floor(Math.max(0, workbenchPx) * 0.61);
  return Math.max(0, Math.min(Math.round(dockPx), maxPx));
}
