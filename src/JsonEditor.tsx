import { useEffect, useRef } from "react";
import { EditorView, basicSetup } from "codemirror";
import { EditorState } from "@codemirror/state";
import { keymap } from "@codemirror/view";
import { editorTheme } from "./codeEditor";

export function JsonEditor({
  value,
  readOnly = false,
  onChange,
  onSave,
}: {
  value: string;
  readOnly?: boolean;
  onChange?: (next: string) => void;
  onSave?: () => void;
}) {
  const root = useRef<HTMLDivElement>(null);
  const view = useRef<EditorView | null>(null);
  const onChangeRef = useRef(onChange);
  onChangeRef.current = onChange;
  const onSaveRef = useRef(onSave);
  onSaveRef.current = onSave;

  useEffect(() => {
    let cancelled = false;
    void import("@codemirror/lang-json").then(({ json }) => {
      if (cancelled || !root.current) return;
      const created = new EditorView({
        parent: root.current,
        doc: value,
        extensions: [
          basicSetup,
          json(),
          editorTheme(),
          EditorView.lineWrapping,
          EditorState.readOnly.of(readOnly),
          keymap.of([
            {
              key: "Mod-s",
              run: () => {
                onSaveRef.current?.();
                return true;
              },
            },
          ]),
          EditorView.updateListener.of((u) => {
            if (u.docChanged && !readOnly) {
              onChangeRef.current?.(u.state.doc.toString());
            }
          }),
        ],
      });
      view.current = created;
    });
    return () => {
      cancelled = true;
      view.current?.destroy();
      view.current = null;
    };
  }, [readOnly]);

  useEffect(() => {
    const v = view.current;
    if (!v) return;
    const current = v.state.doc.toString();
    if (current !== value) {
      v.dispatch({ changes: { from: 0, to: current.length, insert: value } });
    }
  }, [value]);

  return <div className="db-json-editor" ref={root} />;
}
