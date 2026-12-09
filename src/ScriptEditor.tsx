import { useEffect, useRef } from "react";
import { basicSetup, EditorView } from "codemirror";
import { Compartment } from "@codemirror/state";
import { defaultHighlightStyle, syntaxHighlighting } from "@codemirror/language";
import { oneDarkHighlightStyle } from "@codemirror/theme-one-dark";
import { isParameterName } from "./commandParameters";
import { editorTheme, languageForFile } from "./codeEditor";
import { normalizeScript, scriptFilename } from "./scriptType";
import type { ScriptType } from "./scriptType";

export type ScriptEditorHandle = { insertParameter: () => void };

export function ScriptEditor({ text, type, dark, change, handle }: {
  text: string; type: ScriptType; dark: boolean; change: (text: string) => void;
  handle: React.MutableRefObject<ScriptEditorHandle | null>;
}) {
  const root = useRef<HTMLDivElement>(null);
  const view = useRef<EditorView | null>(null);
  const syntax = useRef(new Compartment());
  const current = useRef({ text, change });
  current.current = { text, change };

  useEffect(() => {
    if (!root.current) return;
    const editor = new EditorView({
      parent: root.current,
      doc: current.current.text,
      extensions: [
        basicSetup,
        editorTheme(dark),
        syntaxHighlighting(dark ? oneDarkHighlightStyle : defaultHighlightStyle),
        syntax.current.of([]),
        EditorView.contentAttributes.of({ "aria-label": "脚本内容", spellcheck: "false" }),
        EditorView.updateListener.of((update) => {
          if (update.docChanged) current.current.change(normalizeScript(update.state.doc.toString()));
        }),
      ],
    });
    view.current = editor;
    handle.current = {
      insertParameter() {
        const { from, to } = editor.state.selection.main;
        const selected = editor.state.sliceDoc(from, to);
        const name = isParameterName(selected) ? selected : "参数名";
        editor.dispatch({
          changes: { from, to: name === selected ? to : from, insert: "{{" + name + "}}" },
          selection: { anchor: from + 2, head: from + 2 + name.length },
        });
        editor.focus();
      },
    };
    return () => { view.current = null; handle.current = null; editor.destroy(); };
  }, [dark, handle]);

  useEffect(() => {
    const editor = view.current;
    if (editor && editor.state.doc.toString() !== text) {
      editor.dispatch({ changes: { from: 0, to: editor.state.doc.length, insert: text } });
    }
  }, [text]);

  useEffect(() => {
    const editor = view.current;
    if (!editor) return;
    let active = true;
    const language = languageForFile(scriptFilename("script", type));
    const load = language.load?.() ?? Promise.resolve([]);
    void load.then((extension) => {
      if (active && editor === view.current) editor.dispatch({ effects: syntax.current.reconfigure(extension) });
    }).catch(() => {
      if (active && editor === view.current) editor.dispatch({ effects: syntax.current.reconfigure([]) });
    });
    return () => { active = false; };
  }, [type, dark]);

  return <div ref={root} className="script-editor" />;
}
