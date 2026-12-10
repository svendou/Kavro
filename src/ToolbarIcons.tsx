import type { ReactNode } from "react";

function ToolbarIcon({ children }: { children: ReactNode }) {
  return <svg viewBox="0 0 20 20" width={16} height={16} fill="none" stroke="currentColor"
    strokeWidth={1.45} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{children}</svg>;
}

export function ClearDisplayIcon() {
  return <ToolbarIcon>
    <rect x="2.75" y="4" width="14.5" height="12" rx="2.5" />
    <path d="m6 8 2 2-2 2m4.75 0h3.25" />
    <path d="m13 6.5 2-2" />
  </ToolbarIcon>;
}

export function TextEditorIcon() {
  return <ToolbarIcon>
    <path d="M11 3H5.5A2.5 2.5 0 0 0 3 5.5v9A2.5 2.5 0 0 0 5.5 17h9a2.5 2.5 0 0 0 2.5-2.5V9" />
    <path d="m9 11 .5-2.75L14.75 3a1.6 1.6 0 0 1 2.25 2.25l-5.25 5.25L9 11Zm-3 3h6" />
  </ToolbarIcon>;
}

export function ScriptIcon() {
  return <ToolbarIcon>
    <path d="M6 2.75h5.5L16 7.25V15A2.25 2.25 0 0 1 13.75 17.25h-7.5A2.25 2.25 0 0 1 4 15V5a2.25 2.25 0 0 1 2-2.25Z" />
    <path d="M11.5 2.75v3a1.5 1.5 0 0 0 1.5 1.5h3M7.75 9.75l-1.5 1.5 1.5 1.5m4.5-3 1.5 1.5-1.5 1.5" />
  </ToolbarIcon>;
}
