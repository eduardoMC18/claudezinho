import { autocompletion, closeBrackets, closeBracketsKeymap, completionKeymap } from '@codemirror/autocomplete';
import { defaultKeymap, history, historyKeymap, indentWithTab } from '@codemirror/commands';
import { cpp } from '@codemirror/lang-cpp';
import { go } from '@codemirror/lang-go';
import { html } from '@codemirror/lang-html';
import { java } from '@codemirror/lang-java';
import { javascript } from '@codemirror/lang-javascript';
import { php } from '@codemirror/lang-php';
import { python } from '@codemirror/lang-python';
import { rust } from '@codemirror/lang-rust';
import { sql } from '@codemirror/lang-sql';
import {
  bracketMatching, HighlightStyle, indentOnInput, StreamLanguage, syntaxHighlighting, syntaxTree, type LanguageSupport,
} from '@codemirror/language';
import { csharp, kotlin } from '@codemirror/legacy-modes/mode/clike';
import { linter, type Diagnostic } from '@codemirror/lint';
import { highlightSelectionMatches, searchKeymap } from '@codemirror/search';
import { Compartment, EditorState, RangeSet, StateEffect, StateField, type Extension } from '@codemirror/state';
import {
  Decoration, drawSelection, EditorView, gutter, GutterMarker, highlightActiveLine, highlightActiveLineGutter,
  hoverTooltip, keymap, lineNumbers, type DecorationSet,
} from '@codemirror/view';
import { tags as t } from '@lezer/highlight';
import { forwardRef, useEffect, useImperativeHandle, useRef } from 'react';

export type Severity = 'error' | 'warning' | 'suggestion' | 'correct';
export interface LineNote { line: number; end_line: number; severity: Severity; title: string; explanation: string; suggestion?: string }

export const SEVERITY_LABEL: Record<Severity, string> = { error: 'Erro', warning: 'Atenção', suggestion: 'Sugestão', correct: 'Correto' };

// ---------- linguagens ----------

function languageFor(id: string): Extension {
  const map: Record<string, () => LanguageSupport | Extension> = {
    python: () => python(),
    javascript: () => javascript({ jsx: true }),
    typescript: () => javascript({ typescript: true }),
    c: () => cpp(),
    cpp: () => cpp(),
    java: () => java(),
    sql: () => sql(),
    html: () => html(),
    php: () => php(),
    rust: () => rust(),
    go: () => go(),
    csharp: () => StreamLanguage.define(csharp),
    kotlin: () => StreamLanguage.define(kotlin),
  };
  return (map[id] ?? map.python)();
}

// ---------- cores do código (grafite, sem azul saturado; legível sobre o editor claro) ----------

const highlight = HighlightStyle.define([
  { tag: [t.keyword, t.controlKeyword, t.moduleKeyword, t.operatorKeyword], color: 'var(--code-keyword)', fontWeight: '600' },
  { tag: [t.definitionKeyword, t.modifier], color: 'var(--code-keyword)' },
  { tag: [t.string, t.special(t.string), t.regexp], color: 'var(--code-string)' },
  { tag: [t.number, t.bool, t.null, t.atom], color: 'var(--code-number)' },
  { tag: [t.comment, t.lineComment, t.blockComment], color: 'var(--code-comment)', fontStyle: 'italic' },
  { tag: [t.function(t.variableName), t.function(t.propertyName)], color: 'var(--code-function)' },
  { tag: [t.definition(t.variableName), t.definition(t.function(t.variableName))], color: 'var(--code-def)', fontWeight: '600' },
  { tag: [t.typeName, t.className, t.namespace], color: 'var(--code-type)' },
  { tag: [t.propertyName], color: 'var(--code-property)' },
  { tag: [t.operator, t.punctuation, t.bracket], color: 'var(--code-punct)' },
  { tag: [t.tagName], color: 'var(--code-type)' },
  { tag: [t.attributeName], color: 'var(--code-property)' },
  { tag: t.invalid, color: 'var(--danger)' },
]);

// Cores por variáveis CSS (tokens.css): o mesmo tema serve ao claro e ao escuro; a cor secundária marca cursor e seleção.
const theme = EditorView.theme({
  '&': { height: '100%', fontSize: '13px', backgroundColor: 'var(--code-bg)', color: 'var(--ink)' },
  '.cm-scroller': { fontFamily: '"Cascadia Code", "Consolas", "JetBrains Mono", monospace', lineHeight: '1.6' },
  '.cm-content': { padding: '10px 0', caretColor: 'var(--accent)' },
  '.cm-cursor, .cm-dropCursor': { borderLeftColor: 'var(--accent)', borderLeftWidth: '2px' },
  '.cm-gutters': { backgroundColor: 'var(--solid-4)', color: 'var(--code-gutter-ink)', borderRight: '1px solid var(--line)' },
  '.cm-activeLine': { backgroundColor: 'rgba(var(--tint-rgb), .05)' },
  '.cm-activeLineGutter': { backgroundColor: 'rgba(var(--accent-rgb), .14)', color: 'var(--ink)' },
  '&.cm-focused .cm-selectionBackground, .cm-selectionBackground, ::selection': { backgroundColor: 'rgba(var(--accent-rgb), .26) !important' },
  '.cm-selectionMatch': { backgroundColor: 'rgba(var(--accent-rgb), .12)' },
  '.cm-matchingBracket': { backgroundColor: 'rgba(var(--accent-rgb), .16)', outline: '1px solid rgba(var(--accent-rgb), .55)', color: 'inherit' },
  '.cm-nonmatchingBracket': { backgroundColor: 'rgba(var(--danger-rgb), .15)', color: 'var(--danger)' },
  '.cm-tooltip': { border: '0', borderRadius: '12px', backgroundColor: 'var(--solid)', color: 'var(--ink)', boxShadow: '0 0 0 1px var(--line), 0 8px 24px -6px rgba(0,0,0,.25)' },
  '.cm-tooltip-lint': { padding: '2px' },
  '.cm-diagnostic-error': { borderLeft: '3px solid var(--danger)' },
  '.cm-panels': { backgroundColor: 'var(--solid-3)', color: 'var(--ink)' },
  '&.cm-focused': { outline: 'none' },
});

// ---------- observações da correção (linhas marcadas) ----------

interface Mark { from: number; to: number; note: LineNote }
const setNotes = StateEffect.define<LineNote[]>();
const flashLine = StateEffect.define<number | null>();

const SEV_ORDER: Record<Severity, number> = { error: 0, warning: 1, suggestion: 2, correct: 3 };

const notesField = StateField.define<{ marks: Mark[]; deco: DecorationSet; flash: number | null }>({
  create: () => ({ marks: [], deco: Decoration.none, flash: null }),
  update(value, tr) {
    let marks = value.marks;
    let flash = value.flash;
    if (tr.docChanged) {
      // as observações acompanham o texto: digitar acima de uma linha marcada não desloca a marcação para o lugar errado
      marks = marks.map((m) => ({ ...m, from: tr.changes.mapPos(m.from, -1), to: tr.changes.mapPos(m.to, 1) }))
        .filter((m) => m.to >= m.from);
    }
    for (const e of tr.effects) {
      if (e.is(setNotes)) {
        const doc = tr.state.doc;
        marks = e.value.filter((n) => n.line >= 1 && n.line <= doc.lines).map((n) => {
          const last = Math.min(Math.max(n.end_line, n.line), doc.lines);
          return { from: doc.line(n.line).from, to: doc.line(last).to, note: n };
        });
      }
      if (e.is(flashLine)) flash = e.value;
    }
    if (marks === value.marks && flash === value.flash && !tr.docChanged) return value;
    const doc = tr.state.doc;
    const perLine = new Map<number, Severity>();
    for (const m of marks) {
      const a = doc.lineAt(Math.min(m.from, doc.length)).number, b = doc.lineAt(Math.min(m.to, doc.length)).number;
      for (let l = a; l <= b; l++) {
        const cur = perLine.get(l);
        if (!cur || SEV_ORDER[m.note.severity] < SEV_ORDER[cur]) perLine.set(l, m.note.severity);
      }
    }
    const ranges = [...perLine.entries()].sort((x, y) => x[0] - y[0]).map(([l, sev]) =>
      Decoration.line({ class: `cm-lab-line cm-lab-${sev}${flash === l ? ' cm-lab-flash' : ''}`, attributes: { 'data-note-line': String(l), 'data-severity': sev } })
        .range(doc.line(l).from));
    if (flash && !perLine.has(flash) && flash <= doc.lines) ranges.push(Decoration.line({ class: 'cm-lab-flash' }).range(doc.line(flash).from));
    ranges.sort((x, y) => x.from - y.from);
    return { marks, deco: Decoration.set(ranges), flash };
  },
  provide: (f) => EditorView.decorations.from(f, (v) => v.deco),
});

class SevMarker extends GutterMarker {
  constructor(readonly sev: Severity, readonly count: number) { super(); }
  eq(o: SevMarker) { return o.sev === this.sev && o.count === this.count; }
  toDOM() {
    const el = document.createElement('span');
    el.className = `cm-lab-dot cm-lab-dot-${this.sev}`;
    el.title = `${SEVERITY_LABEL[this.sev]}${this.count > 1 ? ` (+${this.count - 1})` : ''}`;
    return el;
  }
}

const notesGutter = gutter({
  class: 'cm-lab-gutter',
  markers: (view) => {
    const { marks } = view.state.field(notesField);
    const doc = view.state.doc;
    const first = new Map<number, { sev: Severity; count: number }>();
    for (const m of marks) {
      const l = doc.lineAt(Math.min(m.from, doc.length)).number;
      const cur = first.get(l);
      if (!cur) first.set(l, { sev: m.note.severity, count: 1 });
      else first.set(l, { sev: SEV_ORDER[m.note.severity] < SEV_ORDER[cur.sev] ? m.note.severity : cur.sev, count: cur.count + 1 });
    }
    return RangeSet.of([...first.entries()].sort((a, b) => a[0] - b[0]).map(([l, v]) => new SevMarker(v.sev, v.count).range(doc.line(l).from)));
  },
  initialSpacer: () => new SevMarker('correct', 1),
});

/** Explicação contextual ao passar o mouse sobre uma linha marcada. */
const notesTooltip = hoverTooltip((view, pos) => {
  const line = view.state.doc.lineAt(pos);
  const hits = view.state.field(notesField).marks.filter((m) => m.from <= line.to && m.to >= line.from);
  if (!hits.length) return null;
  return {
    pos: line.from,
    end: line.to,
    above: true,
    create: () => {
      const dom = document.createElement('div');
      dom.className = 'cm-lab-tip';
      for (const h of hits.sort((a, b) => SEV_ORDER[a.note.severity] - SEV_ORDER[b.note.severity])) {
        const box = document.createElement('div');
        box.className = `cm-lab-tip-item cm-lab-tip-${h.note.severity}`;
        const head = document.createElement('b');
        head.textContent = `${SEVERITY_LABEL[h.note.severity]} · ${h.note.title}`;
        const p = document.createElement('p');
        p.textContent = h.note.explanation;
        box.append(head, p);
        if (h.note.suggestion) {
          const s = document.createElement('p');
          s.className = 'cm-lab-tip-sug';
          s.textContent = `Como melhorar: ${h.note.suggestion}`;
          box.append(s);
        }
        dom.append(box);
      }
      return { dom };
    },
  };
}, { hoverTime: 250 });

/** Erros de sintaxe que o próprio parser encontra (quando a linguagem tem parser completo). */
const syntaxLinter = linter((view) => {
  const out: Diagnostic[] = [];
  syntaxTree(view.state).iterate({
    enter: (node) => {
      if (node.type.isError && out.length < 20) {
        const from = node.from, to = Math.max(node.to, Math.min(node.from + 1, view.state.doc.length));
        out.push({ from, to, severity: 'error', message: 'Possível erro de sintaxe aqui.' });
      }
    },
  });
  return out;
}, { delay: 700 });

/** Nonce da CSP para os estilos que o CodeMirror injeta (gerado pelo processo principal a cada carregamento). */
const styleNonce = () => document.querySelector<HTMLMetaElement>('meta[name="estudo-style-nonce"]')?.content ?? '';

// ---------- componente ----------

export interface CodeEditorHandle {
  getValue(): string;
  revealLine(line: number): void;
  focus(): void;
}

interface Props {
  /** Ao mudar, o conteúdo é substituído por `value` (ex.: outro exercício). */
  docKey: string;
  value: string;
  language: string;
  readOnly?: boolean;
  notes?: LineNote[];
  onChange?(value: string): void;
  ariaLabel: string;
  dataRole: string;
}

export const CodeEditor = forwardRef<CodeEditorHandle, Props>(function CodeEditor(
  { docKey, value, language, readOnly = false, notes, onChange, ariaLabel, dataRole }, ref) {
  const host = useRef<HTMLDivElement>(null);
  const view = useRef<EditorView | null>(null);
  const langComp = useRef(new Compartment());
  const roComp = useRef(new Compartment());
  const changeCb = useRef(onChange);
  changeCb.current = onChange;

  useEffect(() => {
    const v = new EditorView({
      parent: host.current!,
      state: EditorState.create({
        doc: value,
        extensions: [
          EditorView.cspNonce.of(styleNonce()),
          lineNumbers(), highlightActiveLineGutter(), notesGutter, history(), drawSelection(), indentOnInput(),
          bracketMatching(), closeBrackets(), autocompletion({ activateOnTyping: false }), highlightActiveLine(),
          highlightSelectionMatches(), EditorState.tabSize.of(4),
          keymap.of([...closeBracketsKeymap, ...defaultKeymap, ...searchKeymap, ...historyKeymap, ...completionKeymap, indentWithTab]),
          syntaxHighlighting(highlight), theme, notesField, notesTooltip, syntaxLinter,
          langComp.current.of(languageFor(language)),
          roComp.current.of([EditorState.readOnly.of(readOnly), EditorView.editable.of(!readOnly)]),
          EditorView.contentAttributes.of({ 'aria-label': ariaLabel, spellcheck: 'false', autocorrect: 'off', autocapitalize: 'off' }),
          EditorView.updateListener.of((u) => { if (u.docChanged) changeCb.current?.(u.state.doc.toString()); }),
        ],
      }),
    });
    view.current = v;
    (host.current as unknown as { __cm?: EditorView }).__cm = v; // gancho do autoteste
    return () => { v.destroy(); view.current = null; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // outro exercício (ou solução nova): troca o conteúdo inteiro
  useEffect(() => {
    const v = view.current;
    if (!v || v.state.doc.toString() === value) return;
    v.dispatch({ changes: { from: 0, to: v.state.doc.length, insert: value }, effects: setNotes.of([]) });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [docKey]);

  useEffect(() => { view.current?.dispatch({ effects: langComp.current.reconfigure(languageFor(language)) }); }, [language]);
  useEffect(() => {
    view.current?.dispatch({ effects: roComp.current.reconfigure([EditorState.readOnly.of(readOnly), EditorView.editable.of(!readOnly)]) });
  }, [readOnly]);
  useEffect(() => { view.current?.dispatch({ effects: setNotes.of(notes ?? []) }); }, [notes]);

  useImperativeHandle(ref, () => ({
    getValue: () => view.current?.state.doc.toString() ?? '',
    focus: () => view.current?.focus(),
    revealLine: (line: number) => {
      const v = view.current;
      if (!v) return;
      const l = v.state.doc.line(Math.min(Math.max(line, 1), v.state.doc.lines));
      v.dispatch({ selection: { anchor: l.from }, effects: [EditorView.scrollIntoView(l.from, { y: 'center' }), flashLine.of(l.number)], scrollIntoView: true });
      v.focus();
      window.setTimeout(() => view.current?.dispatch({ effects: flashLine.of(null) }), 1200);
    },
  }), []);

  return <div ref={host} className="code-editor" data-editor={dataRole} data-language={language} />;
});
