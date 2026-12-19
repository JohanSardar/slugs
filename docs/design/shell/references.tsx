import { useEffect, useRef, useState, type RefObject } from "react";
import { X, Quote, MessageSquarePlus, Copy, Link2, Reply } from "lucide-react";
import "./references.css";

import { useComposer, type Citation } from "./composer";
type Menu = { x: number; y: number; items: Citation[]; picker?: boolean };
const params = new URLSearchParams(location.search);
export const linkedThread = params.has("item")
  ? Number(params.get("thread"))
  : -1;
const targets = "[data-cite]";
function describe(el: HTMLElement): Citation {
  return {
    key: el.dataset.cite!,
    label: el.dataset.label || el.dataset.cite!,
    text: el.dataset.excerpt || el.innerText.trim(),
    snapshot: el.textContent ?? "",
    linkable: el.hasAttribute("data-link"),
  };
}
function readSelection(root: HTMLElement) {
  const sel = window.getSelection();
  if (!sel?.rangeCount || sel.isCollapsed || !sel.toString().trim()) return;
  const range = sel.getRangeAt(0);
  if (!root.contains(range.commonAncestorContainer)) return;
  const parent = range.commonAncestorContainer;
  const el = (
    parent instanceof Element ? parent : parent.parentElement
  )?.closest<HTMLElement>(targets);
  if (!el || !root.contains(el)) return;
  const before = document.createRange();
  before.selectNodeContents(el);
  before.setEnd(range.startContainer, range.startOffset);
  return {
    item: {
      ...describe(el),
      text: sel.toString(),
      fragment: range.toString(),
      offset: before.toString().length,
    },
    rect: range.getBoundingClientRect(),
  };
}
function locate(el: HTMLElement, c: Citation) {
  if (
    c.offset === undefined ||
    !c.fragment ||
    el.textContent?.slice(c.offset, c.offset + c.fragment.length) !== c.fragment
  )
    return;
  const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
  const r = document.createRange();
  let pos = 0,
    started = false;
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    const end = pos + node.textContent!.length;
    if (!started && c.offset < end) {
      r.setStart(node, c.offset - pos);
      started = true;
    }
    if (started && c.offset + c.fragment.length <= end) {
      r.setEnd(node, c.offset + c.fragment.length - pos);
      return r;
    }
    pos = end;
  }
}
export function useReferences(
  thread: number,
  chat: RefObject<HTMLDivElement | null>,
  input: RefObject<HTMLDivElement | null>,
  name: string,
  reveal: (key: string) => boolean | void,
) {
  const composer = useComposer(thread, input, name, jump);
  const [menu, show] = useState<Menu | null>(null);

  const [notice, notify] = useState("");
  const [saved, viewSaved] = useState<Citation | null>(null);
  const returning = useRef<Range | null>(null);
  const popup = useRef<HTMLDivElement>(null);
  function add(item: Citation, note = false) {
    show(null);
    getSelection()?.removeAllRanges();
    composer.insert([item], note);
  }
  function jump(c: Citation) {
    viewSaved(null);
    show(null);
    if (reveal(c.key)) return;
    requestAnimationFrame(() => {
      const el = chat.current?.querySelector<HTMLElement>(
        `[data-cite="${CSS.escape(c.key)}"]`,
      );
      if (!el) {
        viewSaved(c);
        return;
      }
      if (c.fragment) {
        el.querySelectorAll("details").forEach((d) => {
          if (d.textContent?.includes(c.fragment!)) d.open = true;
        });
      }
      const r = locate(el, c);
      if (
        (c.fragment && !r) ||
        (!c.fragment && c.snapshot !== el.textContent)
      ) {
        viewSaved(c);
        return;
      }
      const box = (r || el).getBoundingClientRect(),
        view = chat.current!.getBoundingClientRect();
      chat.current!.scrollTop += box.top - view.top - view.height / 3;
      if (!matchMedia("(prefers-reduced-motion: reduce)").matches)
        el.animate(
          [
            { backgroundColor: "var(--msg)" },
            { backgroundColor: "transparent" },
          ],
          { duration: 850 },
        );
      if (r) {
        returning.current = r;
        const sel = getSelection();
        sel?.removeAllRanges();
        sel?.addRange(r);
      }
    });
  }
  useEffect(() => {
    if (thread !== linkedThread) return;
    const key = params.get("item");
    if (!key) return;
    const target = chat.current?.querySelector<HTMLElement>(
      `[data-cite="${CSS.escape(key)}"]`,
    );
    if (target) {
      const item = describe(target);
      const start = Number(params.get("from")),
        end = Number(params.get("to"));
      if (
        Number.isInteger(start) &&
        Number.isInteger(end) &&
        start >= 0 &&
        end > start &&
        end <= item.snapshot!.length
      ) {
        item.offset = start;
        item.fragment = item.snapshot!.slice(start, end);
      }
      jump(item);
    } else notify("This item is unavailable in this preview.");
  }, []);
  async function copy(c: Citation, link = false) {
    const url = new URL(location.href);
    url.searchParams.set("thread", String(thread));
    url.searchParams.set("item", c.key);
    url.searchParams.delete("from");
    url.searchParams.delete("to");
    if (c.offset !== undefined && c.fragment) {
      url.searchParams.set("from", String(c.offset));
      url.searchParams.set("to", String(c.offset + c.fragment.length));
    }
    const text = link ? url.href : c.text;
    try {
      await navigator.clipboard.writeText(text);
      notify(link ? "Local link copied" : "Copied");
    } catch {
      viewSaved({ ...c, label: "Select to copy", text });
    }
    show(null);
    getSelection()?.removeAllRanges();
  }
  useEffect(() => {
    const root = chat.current!;
    const close = () => show(null);
    function selection() {
      const sel = getSelection();
      if (
        returning.current &&
        sel?.rangeCount &&
        sel.getRangeAt(0) === returning.current
      )
        return;
      returning.current = null;
      const found = readSelection(root);
      if (found) {
        const { item, rect } = found;
        show({
          items: [item],
          x: rect.left + rect.width / 2,
          y: rect.top > 60 ? rect.top - 49 : rect.bottom + 6,
        });
      } else show((prev) => (prev?.items[0]?.fragment ? null : prev));
    }
    function context(e: MouseEvent) {
      if (
        !(e.target instanceof Element) ||
        e.target.closest("input,textarea,a")
      )
        return;
      const el = e.target.closest<HTMLElement>(targets);
      if (!el) return;
      const selected = readSelection(root);
      if (selected && getSelection()?.containsNode(el, true)) return;
      e.preventDefault();
      show({ items: [describe(el)], x: e.clientX, y: e.clientY });
    }
    function dismiss(e: Event) {
      if (!popup.current?.contains(e.target as Node)) close();
    }
    function keyboard(e: KeyboardEvent) {
      if (e.key === "Escape") {
        close();
        viewSaved(null);
        notify("");
        composer.close();
        getSelection()?.removeAllRanges();
      }
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "l") {
        const selected = readSelection(root);
        if (selected) {
          e.preventDefault();
          add(selected.item);
        }
      }
    }
    document.addEventListener("selectionchange", selection);
    document.addEventListener("pointerdown", dismiss);
    document.addEventListener("keydown", keyboard);
    root.addEventListener("contextmenu", context);
    root.addEventListener("scroll", close);
    window.addEventListener("resize", close);
    return () => {
      document.removeEventListener("selectionchange", selection);
      document.removeEventListener("pointerdown", dismiss);
      document.removeEventListener("keydown", keyboard);
      root.removeEventListener("contextmenu", context);
      root.removeEventListener("scroll", close);
      window.removeEventListener("resize", close);
    };
  }, [thread]);
  useEffect(() => {
    show(null);
    composer.close();
    viewSaved(null);
  }, [thread]);
  useEffect(() => {
    if (!notice) return;
    const t = setTimeout(() => notify(""), 2000);
    return () => clearTimeout(t);
  }, [notice]);
  function pick() {
    const rect = input.current!.getBoundingClientRect();
    getSelection()?.removeAllRanges();
    const items = Array.from(
      chat.current!.querySelectorAll<HTMLElement>(targets),
      describe,
    );
    show({ x: rect.left + 130, y: rect.top - 320, items, picker: true });
    requestAnimationFrame(() =>
      popup.current?.querySelector("button")?.focus(),
    );
  }
  const current = menu?.items[0];
  return {
    ...composer,
    describe,
    copy,
    add,
    jump,
    notify,
    pick,
    composer: (
      <>
        {notice && (
          <div className="refNotice" role="status">
            {notice}
          </div>
        )}
        {saved && (
          <div className="savedRef">
            <button
              type="button"
              aria-label="Close excerpt"
              onClick={() => viewSaved(null)}
            >
              <X />
            </button>
            <strong>
              {saved.label === "Select to copy"
                ? saved.label
                : "Saved excerpt · " + saved.label}
            </strong>
            <div>{saved.text}</div>
          </div>
        )}
        {composer.shelf}
      </>
    ),

    overlay: menu && current && (
      <div
        ref={popup}
        role="group"
        aria-label="Reference actions"
        className={"refMenu" + (menu.picker ? " picker" : "")}
        style={
          { "--x": menu.x + "px", "--y": menu.y + "px" } as React.CSSProperties
        }
        onPointerDown={(e) => {
          if (e.pointerType === "mouse") e.preventDefault();
        }}
      >
        {menu.picker ? (
          menu.items.map((c) => (
            <button key={c.key} onClick={() => add(c)}>
              <strong>{c.label}</strong>
              <span>{c.text}</span>
            </button>
          ))
        ) : (
          <>
            <button className="citeAction" onClick={() => add(current)}>
              {current.fragment ? <Quote /> : <Reply />}
              {current.fragment ? "Cite" : "Reply"}
            </button>
            <button
              aria-label="Comment"
              title="Comment"
              onClick={() => add(current, true)}
            >
              <MessageSquarePlus />
            </button>
            <button
              aria-label="Copy"
              title="Copy"
              onClick={() => copy(current)}
            >
              <Copy />
            </button>
            {current.linkable && (
              <button
                aria-label="Copy link"
                title="Copy local link to this item"
                onClick={() => copy(current, true)}
              >
                <Link2 />
              </button>
            )}
          </>
        )}
      </div>
    ),
  };
}
