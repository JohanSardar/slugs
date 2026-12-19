import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type RefObject,
} from "react";
import { Schema, type Node as Doc } from "prosemirror-model";
import { EditorState, TextSelection } from "prosemirror-state";
import { EditorView } from "prosemirror-view";
import { keymap } from "prosemirror-keymap";
import { baseKeymap } from "prosemirror-commands";
import { history, undo, redo, closeHistory } from "prosemirror-history";
import { ArrowUpRight, Check, Trash2, Paperclip } from "lucide-react";
import { Atlas } from "./examples";
import gmail from "./images/gmail.webp";
import calendar from "./images/calendar.webp";
import notion from "./images/notion.svg";
import "./composer.css";

const icons = {
  Quote: "M4 5h6v9l-4 5H3l3-5H4z M15 5h6v9l-4 5h-3l3-5h-2z",
  Chart: "M4 19V9m8 10V4m8 15v-6",
  File: "M5 3h9l5 5v13H5z M14 3v6h5M9 13h6m-6 4h5",
  Image: "M3 4h18v16H3z M4 17l5-5 4 4 3-3 5 5 M15 9h1",
  Star: "M12 2l3 6.5 7 1-5 5 1.2 7L12 18l-6.2 3.5 1.2-7-5-5 7-1z",
  Code: "M7 7l-5 5 5 5m10-10 5 5-5 5M14 4l-4 16",
};
type Icon = keyof typeof icons;
export type Citation = {
  key: string;
  label: string;
  text: string;
  offset?: number;
  fragment?: string;
  note?: string;
  snapshot?: string;
  linkable?: boolean;
  file?: boolean;
  preview?: string;
  icon?: Icon;
  alias?: string;
};
const brand: Record<string, string> = {
  Gmail: gmail,
  Calendar: calendar,
  "Test notes": notion,
};
function symbol(c: Citation): Icon {
  return (
    c.icon ??
    (c.file
      ? c.preview
        ? "Image"
        : "File"
      : c.label === "Test notes"
        ? "Chart"
        : "Quote")
  );
}
function caption(c: Citation) {
  return c.alias?.trim() || c.text;
}
function Glyph({ item, large = false }: { item: Citation; large?: boolean }) {
  if (large && !item.icon && item.label === "Atlas") return <Atlas />;
  const src =
    (large && item.preview) ||
    (!item.icon && Object.hasOwn(brand, item.label) && brand[item.label]);
  return src ? (
    <img src={src} alt="" />
  ) : (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={2}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d={icons[symbol(item)]} />
    </svg>
  );
}
const schema = new Schema({
  nodes: {
    doc: { content: "inline*", whitespace: "pre" },
    text: { group: "inline" },
    token: {
      inline: true,
      group: "inline",
      atom: true,
      attrs: { item: {} },
      leafText: (n) => caption(n.attrs.item),
      toDOM: (n) => {
        const c: Citation = n.attrs.item;
        return [
          "span",
          {
            class: "inlineRef",
            role: "button",
            tabindex: "0",
            title: c.text,
            "aria-label": "Edit " + caption(c),
          },
          [
            "http://www.w3.org/2000/svg svg",
            {
              viewBox: "0 0 24 24",
              fill: "none",
              stroke: "currentColor",
              "stroke-width": 2,
              "stroke-linejoin": "round",
              "stroke-linecap": "round",
              "aria-hidden": "true",
            },
            ["http://www.w3.org/2000/svg path", { d: icons[symbol(c)] }],
          ],
          ["span", caption(c)],
        ];
      },
    },
  },
});
function empty(doc?: Doc) {
  return EditorState.create({
    schema,
    doc,
    selection: doc ? TextSelection.create(doc, doc.content.size) : undefined,
    plugins: [
      history(),
      keymap({ "Mod-z": undo, "Mod-y": redo, "Mod-Shift-z": redo }),
      keymap(baseKeymap),
    ],
  });
}
function entries(doc?: Doc) {
  const out: { pos: number; item: Citation }[] = [];
  doc?.forEach((node, pos) => {
    if (node.type === schema.nodes.token)
      out.push({ pos, item: node.attrs.item });
  });
  return out;
}

export function useComposer(
  thread: number,
  input: RefObject<HTMLDivElement | null>,
  name: string,
  jump: (item: Citation) => void,
  initial?: Doc,
) {
  const [store] = useState(
    () =>
      new Map<number, EditorState>(initial ? [[thread, empty(initial)]] : []),
  );
  const states = useRef(store);
  const sent = useRef(new Map<string, Doc>());
  const view = useRef<EditorView | null>(null);
  const urls = useRef(new Set<string>());
  const [editing, edit] = useState<number | null>(null);
  const [, redraw] = useState(0);
  const doc = states.current.get(thread)?.doc;
  const tokens = entries(doc);
  const active = tokens.find((t) => t.pos === editing)?.item;
  function focus() {
    view.current?.focus();
  }
  function insert(items: Citation[], comment = false) {
    const v = view.current;
    if (!v || !items.length) return;
    const at = v.state.selection.from;
    const tr = closeHistory(v.state.tr).insert(
      at,
      items.map((item) => schema.nodes.token.create({ item })),
    );
    v.dispatch(
      tr
        .setSelection(TextSelection.create(tr.doc, at + items.length))
        .scrollIntoView(),
    );
    edit(comment ? at : null);
    if (!comment) focus();
  }
  function attach(files: FileList | null) {
    if (!files) return;
    insert(
      Array.from(files, (file) => {
        const preview = file.type.startsWith("image/")
          ? URL.createObjectURL(file)
          : undefined;
        if (preview) urls.current.add(preview);
        return {
          key: file.name,
          label: "File",
          text: file.name,
          file: true,
          preview,
        };
      }),
    );
  }
  useEffect(
    () => () => {
      urls.current.forEach((url) => URL.revokeObjectURL(url));
    },
    [],
  );
  useLayoutEffect(() => {
    edit(null);
    const mount = input.current!;
    const editor: EditorView = new EditorView(mount, {
      state: states.current.get(thread) ?? empty(),
      attributes: {
        role: "textbox",
        "aria-multiline": "true",
        "aria-label": "Message " + name,
        "data-placeholder": "Message " + name + "…",
        class: "promptEditor",
      },
      dispatchTransaction(tr) {
        const next = editor.state.apply(tr);
        editor.updateState(next);
        states.current.set(thread, next);
        if (tr.docChanged) {
          edit(null);
          redraw((i) => i + 1);
        }
      },
      handleClickOn(_v, _pos, node, pos) {
        if (node.type !== schema.nodes.token) return false;
        edit(pos);
        return true;
      },
      handleKeyDown(v, e) {
        if (e.isComposing) return false;
        if (e.key === "Backspace" || e.key === "Delete") {
          const { from, to, empty } = v.state.selection;
          const start = e.key === "Backspace" && empty ? from - 1 : from;
          if (
            start >= 0 &&
            start < v.state.doc.content.size &&
            v.state.doc.nodeAt(start)?.type === schema.nodes.token
          ) {
            v.dispatch(
              closeHistory(v.state.tr).delete(start, empty ? start + 1 : to),
            );
            return true;
          }
        }
        const token =
          e.target instanceof Element && e.target.closest(".inlineRef");
        if (token && (e.key === "Enter" || e.key === " ")) {
          edit(
            v.posAtDOM(
              token.parentNode!,
              Array.prototype.indexOf.call(token.parentNode!.childNodes, token),
            ),
          );
          return true;
        }
        if (e.key !== "Enter") return false;
        if (e.shiftKey)
          v.dispatch(v.state.tr.insertText("\n").scrollIntoView());
        else mount.closest("form")?.requestSubmit();
        return true;
      },
      handlePaste(v, e) {
        if (e.clipboardData?.files.length) attach(e.clipboardData.files);
        else
          v.dispatch(
            v.state.tr
              .insertText(e.clipboardData?.getData("text/plain") ?? "")
              .scrollIntoView(),
          );
        return true;
      },
      handleDrop(_v, e) {
        if (!e.dataTransfer?.files.length) return false;
        attach(e.dataTransfer.files);
        return true;
      },
    });
    function syncCaret() {
      const sel = window.getSelection();
      if (
        sel?.isCollapsed &&
        sel.anchorNode &&
        editor.dom.contains(sel.anchorNode)
      ) {
        const pos = editor.posAtDOM(sel.anchorNode, sel.anchorOffset);
        if (pos >= 0 && editor.state.selection.from !== pos)
          editor.dispatch(
            editor.state.tr.setSelection(
              TextSelection.create(editor.state.doc, pos),
            ),
          );
      }
    }
    document.addEventListener("pointerdown", syncCaret, true);
    view.current = editor;
    return () => {
      document.removeEventListener("pointerdown", syncCaret, true);
      editor.destroy();
      view.current = null;
    };
  }, [thread, name]);
  function modify(pos: number, item?: Citation, done = true) {
    const v = view.current!;
    const tr = item ? v.state.tr : closeHistory(v.state.tr);
    if (item) tr.setNodeMarkup(pos, undefined, { item });
    else tr.delete(pos, pos + 1);
    v.dispatch(tr);
    if (done) {
      edit(null);
      focus();
    } else edit(pos);
  }
  function commit(i: number) {
    const v = view.current!;
    sent.current.set(thread + "-" + i, v.state.doc);
    const fresh = empty();
    states.current.set(thread, fresh);
    v.updateState(fresh);
    edit(null);
    focus();
  }
  function message(
    i: number,
    revision?: Doc,
    formatText?: (text: string) => React.ReactNode,
  ) {
    const nodes: React.ReactNode[] = [];
    (revision ?? sent.current.get(thread + "-" + i))?.forEach((n, pos) => {
      if (n.isText) {
        nodes.push(
          formatText ? <span key={pos}>{formatText(n.text!)}</span> : n.text,
        );
        return;
      }
      const c: Citation = n.attrs.item;
      nodes.push(
        <span key={pos} className="sentToken">
          <button
            type="button"
            className="inlineRef"
            title={c.text}
            onClick={(event) => {
              if (!c.file) jump(c);
              else
                event.currentTarget.parentElement
                  ?.querySelector("dialog")
                  ?.showModal();
            }}
            disabled={c.file && !c.preview}
          >
            <Glyph item={c} />
            <span>{caption(c)}</span>
          </button>
          {c.preview && (
            <dialog
              className="photoView"
              aria-label={caption(c)}
              onClick={(event) => event.currentTarget.close()}
            >
              <img src={c.preview} alt={c.text} />
              <button type="button">Close</button>
            </dialog>
          )}
          {c.note && <span className="tokenNote">{c.note}</span>}
        </span>,
      );
    });
    return nodes;
  }
  return {
    insert,
    write: (text: string) => {
      const v = view.current;
      if (v) {
        v.dispatch(v.state.tr.insertText(text).scrollIntoView());
        v.focus();
      }
    },
    attach,
    focus,
    commit,
    doc,
    sentDoc: (i: number) => sent.current.get(thread + "-" + i),
    message,
    close: () => edit(null),
    text: (i: number) => states.current.get(i)?.doc.textContent ?? "",
    hasSources: tokens.length > 0,
    shelf: tokens.length > 0 && (
      <>
        <div className="tokenShelf" aria-label="Attached context">
          {tokens.map(({ pos, item: c }) => (
            <button
              type="button"
              className={c.preview ? "attachment photo" : "attachment"}
              aria-label={"Edit attachment " + caption(c)}
              aria-expanded={editing === pos}
              title={c.text}
              key={pos}
              onClick={() => edit(editing === pos ? null : pos)}
            >
              <Glyph item={c} large />
              {!c.preview && <span>{c.file ? caption(c) : c.label}</span>}
            </button>
          ))}
        </div>
        {active && editing !== null && (
          <div className="tokenEdit" role="group" aria-label="Edit attachment">
            <div className="tokenHead">
              <Glyph item={active} />
              <strong>{active.label}</strong>
              {!active.file && (
                <button type="button" onClick={() => jump(active)}>
                  Source <ArrowUpRight />
                </button>
              )}
              <button
                type="button"
                className="end"
                aria-label="Remove attachment"
                title="Remove attachment"
                onClick={() => modify(editing)}
              >
                <Trash2 />
              </button>
              <button
                type="button"
                onClick={() => {
                  edit(null);
                  focus();
                }}
              >
                <Check />
                Done
              </button>
            </div>
            <div className="excerpt">{active.text}</div>
            <div className="tokenControls">
              <input
                onKeyDown={(e) => {
                  if (e.key === "Enter") {
                    e.preventDefault();
                    edit(null);
                    focus();
                  }
                }}
                aria-label="Token label"
                placeholder="Custom label"
                value={active.alias ?? ""}
                onChange={(e) =>
                  modify(editing, { ...active, alias: e.target.value }, false)
                }
              />
              <button
                type="button"
                title="Source icon"
                aria-label="Source icon"
                aria-pressed={!active.icon}
                onClick={() =>
                  modify(editing, { ...active, icon: undefined }, false)
                }
              >
                <Paperclip />
              </button>
              {(Object.keys(icons) as Icon[]).map((icon) => (
                <button
                  type="button"
                  key={icon}
                  title={icon}
                  aria-label={icon + " icon"}
                  aria-pressed={active.icon === icon}
                  onClick={() => modify(editing, { ...active, icon }, false)}
                >
                  <Glyph item={{ ...active, icon }} />
                </button>
              ))}
            </div>
            <textarea
              key={editing}
              autoFocus
              rows={1}
              aria-label="Comment on reference"
              placeholder="Add a comment…"
              value={active.note ?? ""}
              onChange={(e) =>
                modify(editing, { ...active, note: e.target.value }, false)
              }
            />
          </div>
        )}
      </>
    ),
  };
}

export function textDoc(text: string) {
  return schema.nodes.doc.create(null, text ? schema.text(text) : undefined);
}
