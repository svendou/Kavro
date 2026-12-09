import { useEffect, useRef } from "react";
import { basicSetup, EditorView } from "codemirror";
import { Compartment, EditorState } from "@codemirror/state";
import { defaultHighlightStyle, ensureSyntaxTree, syntaxHighlighting } from "@codemirror/language";
import { oneDarkHighlightStyle } from "@codemirror/theme-one-dark";
import { isParameterName } from "./commandParameters";
import { editorTheme, languageForFile, loadSqlLanguage } from "./codeEditor";
import { isSqlScriptType, normalizeScript, scriptFilename } from "./scriptType";
import type { ScriptType } from "./scriptType";

export type ScriptEditorHandle = {
  insertParameter: () => void;
  firstSyntaxError: (type: ScriptType) => Promise<number | null | undefined>;
};

export function ScriptEditor({ text, type, dark, change, handle, focus, readOnly, label = "脚本内容" }: {
  text: string; type: ScriptType; dark: boolean; change: (text: string) => void; focus?: boolean; readOnly?: boolean; label?: string;
  handle: React.MutableRefObject<ScriptEditorHandle | null>;
}) {
  const root = useRef<HTMLDivElement>(null);
  const view = useRef<EditorView | null>(null);
  const syntax = useRef(new Compartment());
  const editing = useRef(new Compartment());
  const parser = useRef<{ type: ScriptType; ready: Promise<boolean> }>(undefined);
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
        editing.current.of([]),
        EditorView.contentAttributes.of({ "aria-label": label, spellcheck: "false" }),
        EditorView.updateListener.of((update) => {
          if (update.docChanged) current.current.change(normalizeScript(update.state.doc.toString()));
        }),
      ],
    });
    view.current = editor;
    if (focus) editor.focus();
    handle.current = {
      async firstSyntaxError(checkType) {
        const loading = parser.current;
        if (!loading || loading.type !== checkType || !await loading.ready || editor !== view.current || loading !== parser.current) return null;
        const { state } = editor;
        const tree = ensureSyntaxTree(state, state.doc.length, 50);
        if (!tree) return null;
        const cursor = tree.cursor();
        do {
          if (cursor.type.isError) return state.doc.lineAt(cursor.from).number;
        } while (cursor.next());
      },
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
  }, [dark, focus, handle, label]);

  useEffect(() => {
    view.current?.dispatch({ effects: editing.current.reconfigure([
      EditorState.readOnly.of(Boolean(readOnly)),
      EditorView.editable.of(!readOnly),
    ]) });
  }, [readOnly, dark, focus, handle, label]);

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
    const load = isSqlScriptType(type) ? loadSqlLanguage(type)
      : languageForFile(scriptFilename("script", type)).load?.() ?? Promise.resolve([]);
    const ready = load.then((extension) => {
      if (!active || editor !== view.current) return false;
      editor.dispatch({ effects: syntax.current.reconfigure(extension) });
      return true;
    }).catch(() => {
      if (active && editor === view.current) editor.dispatch({ effects: syntax.current.reconfigure([]) });
      return false;
    });
    parser.current = { type, ready };
    return () => { active = false; };
  }, [type, dark]);

  return <div ref={root} className="script-editor" />;
}
