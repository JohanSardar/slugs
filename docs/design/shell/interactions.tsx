import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type RefObject,
} from "react";
import {
  Reply,
  Copy,
  Link2,
  Bookmark,
  GitFork,
  MessageSquarePlus,
  Pencil,
  Ellipsis,
  Search,
  ChevronLeft,
  ChevronRight,
  Check,
  Command,
  BookmarkMinus,
  type LucideIcon,
} from "lucide-react";
import { useComposer, textDoc, type Citation } from "./composer";
import type { Node as Doc } from "prosemirror-model";
import type { useReferences } from "./references";
import "./interactions.css";

export const actionModes = ["Quick", "Menu", "Commands"] as const;
type Mode = (typeof actionModes)[number];
type Refs = ReturnType<typeof useReferences>;
type Item = { key: string; index?: number };
type Version = { docs: Doc[]; at: number };
type Action = { label: string; icon: LucideIcon; run: () => void };
type Saved = { thread: number; cite: Citation };
type Open = {
  item: Item;
  cite: Citation;
  anchor: HTMLElement;
  search?: boolean;
};
function RevisionEditor({
  initial,
  cancel,
  save,
}: {
  initial: Doc;
  cancel: () => void;
  save: (d: Doc) => void;
}) {
  const mount = useRef<HTMLDivElement>(null);
  const c = useComposer(0, mount, "revision", () => {}, initial);
  useLayoutEffect(() => {
    c.focus();
  }, []);
  return (
    <form
      className="revisionEditor"
      onKeyDown={(e) => {
        if (e.key === "Escape") {
          e.stopPropagation();
          cancel();
        }
      }}
      onSubmit={(e) => {
        e.preventDefault();
        if (c.doc?.textContent.trim()) save(c.doc);
      }}
    >
      {c.shelf}
      <div ref={mount} />
      <div className="revisionButtons">
        <button type="button" onClick={cancel}>
          Cancel
        </button>
        <button disabled={!c.doc?.textContent.trim()}>
          <Check />
          Save edit
        </button>
      </div>
    </form>
  );
}
function Popup({
  entry,
  mode,
  actions,
  close,
}: {
  entry: Open;
  mode: Mode;
  actions: Action[];
  close: () => void;
}) {
  const box = useRef<HTMLDivElement>(null);
  const [query, setQuery] = useState("");
  const [command, search] = useState(mode === "Commands" || !!entry.search);
  const results = actions.filter((a) =>
    a.label.toLowerCase().includes(query.toLowerCase()),
  );
  useLayoutEffect(() => {
    const el = box.current!;
    if (command) {
      el.style.removeProperty("left");
      el.style.removeProperty("top");
    } else {
      const r = entry.anchor.getBoundingClientRect();
      el.style.left =
        Math.max(
          8,
          Math.min(innerWidth - el.offsetWidth - 8, r.right - el.offsetWidth),
        ) + "px";
      el.style.top =
        Math.max(8, Math.min(innerHeight - el.offsetHeight - 8, r.bottom + 5)) +
        "px";
    }
    el.querySelector<HTMLElement>("input,button")?.focus({
      preventScroll: true,
    });
    function outside(e: Event) {
      if (
        !el.contains(e.target as Node) &&
        !entry.anchor.contains(e.target as Node)
      )
        close();
    }
    window.addEventListener("pointerdown", outside, true);
    window.addEventListener("focusin", outside);
    window.addEventListener("resize", close);
    window.addEventListener("scroll", outside, true);
    return () => {
      window.removeEventListener("pointerdown", outside, true);
      window.removeEventListener("focusin", outside);
      window.removeEventListener("resize", close);
      window.removeEventListener("scroll", outside, true);
    };
  }, [entry, command]);
  return (
    <>
      {command && <div className="commandShade" />}
      <div
        className={"messageMenu " + (command ? "commandMenu" : "")}
        role="group"
        aria-label="Message actions"
        ref={box}
        onKeyDown={(e) => {
          const choices = Array.from(
            e.currentTarget.querySelectorAll("button"),
          );
          if (!command && e.key === "/") {
            e.preventDefault();
            search(true);
            return;
          }
          if (e.key === "Escape") {
            e.stopPropagation();
            close();
            entry.anchor.focus();
            return;
          }
          if (e.key === "Enter" && e.target instanceof HTMLInputElement) {
            e.preventDefault();
            choices[0]?.click();
          }
          if (!["ArrowDown", "ArrowUp"].includes(e.key) || !choices.length)
            return;
          e.preventDefault();
          const i = choices.indexOf(
            document.activeElement as HTMLButtonElement,
          );
          if (i < 0 && e.key === "ArrowUp") {
            choices.at(-1)?.focus();
            return;
          }
          if (i === 0 && e.key === "ArrowUp" && command) {
            box.current?.querySelector("input")?.focus();
            return;
          }
          choices[
            (i + (e.key === "ArrowDown" ? 1 : -1) + choices.length) %
              choices.length
          ].focus();
        }}
      >
        {command && (
          <>
            <label>
              <Search />
              <input
                aria-label="Find message action"
                placeholder="Find an action…"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
              />
            </label>
            <div className="commandExcerpt">
              {entry.cite.label} · {entry.cite.text}
            </div>
          </>
        )}
        {results.map(({ label, icon: Icon, run }) => (
          <button key={label} onClick={run}>
            <Icon />
            {label}
          </button>
        ))}
        {!command && (
          <button onClick={() => search(true)}>
            <Search />
            Find action <kbd style={{ marginLeft: "auto" }}>/</kbd>
          </button>
        )}
        {!results.length && <p>No matching actions</p>}
      </div>
    </>
  );
}
export function useInteractions(
  thread: number,
  chat: RefObject<HTMLDivElement | null>,
  refs: Refs,
  branch: (cite: Citation) => void,
  changed: (item: Item, text: string) => void,
) {
  const [mode, select] = useState<Mode>(
    () =>
      actionModes.find(
        (m) => m === new URLSearchParams(location.search).get("actions"),
      ) ?? "Quick",
  );
  const [opened, show] = useState<Open | null>(null);
  const [editing, edit] = useState<{ id: string; doc: Doc } | null>(null);
  const [saved, mark] = useState<Saved[]>([]);
  const [versions, setVersions] = useState<Record<string, Version>>({});
  const id = (item: Item) => thread + ":" + item.key;
  const close = () => show(null);
  useEffect(() => {
    close();
    edit(null);
  }, [thread, mode]);
  function citeFor(item: Item) {
    const el = chat.current?.querySelector<HTMLElement>(
      '[data-cite="' + item.key + '"]',
    );
    if (!el) return;
    const cite = refs.describe(el);
    if (versions[id(item)]) cite.linkable = false;
    return cite;
  }
  function actions(item: Item, cite: Citation) {
    const bookmarked = saved.some(
      (s) => s.thread === thread && s.cite.key === item.key,
    );
    const list: Action[] = [];
    const action = (label: string, icon: LucideIcon, run: () => void) =>
      list.push({
        label,
        icon,
        run: () => {
          close();
          run();
        },
      });
    action("Reply", Reply, () => refs.add(cite));
    if (item.key !== "Answer")
      action("Edit message", Pencil, () =>
        edit({
          id: id(item),
          doc:
            revision(item) ??
            (item.index === undefined
              ? textDoc(cite.text)
              : refs.sentDoc(item.index)!),
        }),
      );
    action("Copy", Copy, () => refs.copy(cite));
    action(
      bookmarked ? "Remove bookmark" : "Bookmark",
      bookmarked ? BookmarkMinus : Bookmark,
      () => {
        mark(
          bookmarked
            ? saved.filter(
                (s) => s.thread !== thread || s.cite.key !== item.key,
              )
            : [{ thread, cite }, ...saved],
        );
        refs.notify(bookmarked ? "Bookmark removed" : "Bookmarked in Library");
      },
    );
    action("Start side conversation", GitFork, () => branch(cite));
    action("Comment", MessageSquarePlus, () => refs.add(cite, true));
    if (cite.linkable) action("Copy link", Link2, () => refs.copy(cite, true));
    return list;
  }
  function revision(item: Item, source = thread) {
    const v = versions[source + ":" + item.key];
    return v?.docs[v.at];
  }
  function choose(item: Item, v: Version) {
    setVersions((old) => ({ ...old, [id(item)]: v }));
    changed(item, v.docs[v.at].textContent);
  }
  function editor(item: Item) {
    if (!editing || editing.id !== id(item)) return null;
    return (
      <RevisionEditor
        initial={editing.doc}
        cancel={() => edit(null)}
        save={(doc) => {
          if (!doc.eq(editing.doc)) {
            const docs = [...(versions[id(item)]?.docs ?? [editing.doc]), doc];
            choose(item, { docs, at: docs.length - 1 });
          }
          edit(null);
        }}
      />
    );
  }
  function bar(item: Item) {
    const v = versions[id(item)];
    const bookmarked = saved.some(
      (s) => s.thread === thread && s.cite.key === item.key,
    );
    const active = opened?.item.key === item.key;
    if (editing?.id === id(item)) return null;
    const Icon = mode === "Commands" ? Command : Ellipsis;
    const quick: readonly (readonly [string, LucideIcon])[] =
      mode === "Quick"
        ? ([
            ["Reply", Reply],
            item.key === "Answer" ? ["Copy", Copy] : ["Edit message", Pencil],
            [bookmarked ? "Remove bookmark" : "Bookmark", Bookmark],
          ] as const)
        : [];
    return (
      <div className="messageBar" data-mode={mode} data-open={active}>
        {v && (
          <div className="revisionNav">
            <button
              disabled={!v.at}
              aria-label="Previous version"
              onClick={() => choose(item, { ...v, at: v.at - 1 })}
            >
              <ChevronLeft />
            </button>
            {v.at + 1} / {v.docs.length}
            <button
              disabled={v.at === v.docs.length - 1}
              aria-label="Next version"
              onClick={() => choose(item, { ...v, at: v.at + 1 })}
            >
              <ChevronRight />
            </button>
          </div>
        )}
        {bookmarked && (
          <Bookmark className="savedMark" aria-label="Bookmarked" />
        )}
        {quick.map(([label, Glyph]) => (
          <button
            className="quickAction"
            key={label}
            aria-label={label}
            title={label}
            onClick={() => {
              const c = citeFor(item);
              if (c)
                actions(item, c)
                  .find((a) => a.label === label)
                  ?.run();
            }}
          >
            <Glyph />
          </button>
        ))}
        <button
          aria-expanded={active}
          className="messageTrigger"
          title="Message actions ( / to search)"
          aria-keyshortcuts="/"
          onKeyDown={(e) => {
            if (e.key !== "/") return;
            e.preventDefault();
            const cite = citeFor(item);
            if (cite)
              show({ item, cite, anchor: e.currentTarget, search: true });
          }}
          aria-label={"Actions for " + item.key}
          onClick={(e) => {
            const cite = citeFor(item);
            if (cite)
              show(active ? null : { item, cite, anchor: e.currentTarget });
          }}
        >
          <Icon />
        </button>
      </div>
    );
  }
  return {
    mode,
    select,
    bar,
    revision,
    editor,
    saved,
    saveItem: (key: string) => {
      const cite = citeFor({ key });
      if (cite && !saved.some((s) => s.thread === thread && s.cite.key === key))
        mark([{ thread, cite }, ...saved]);
    },
    overlay: opened && (
      <Popup
        key={opened.item.key}
        entry={opened}
        actions={actions(opened.item, opened.cite)}
        close={close}
        mode={mode}
      />
    ),
  };
}
