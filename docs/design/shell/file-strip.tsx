import { useLayoutEffect, useRef, useState } from "react";
import { ChevronLeft, ChevronRight, PanelLeft } from "lucide-react";
import MarkdownIt from "markdown-it";

const markdown = new MarkdownIt({ html: false });
// The offline study never fetches external images embedded in instructions.
markdown.renderer.rules.image = (tokens, i) =>
  markdown.utils.escapeHtml(tokens[i].content);
export function MarkdownView({ source }: { source: string }) {
  return (
    <article
      tabIndex={0}
      className="instructionPreview"
      dangerouslySetInnerHTML={{ __html: markdown.render(source) }}
    />
  );
}
export function FileStrip({
  names,
  active,
  choose,
  open,
  toggle,
}: {
  names: string[];
  active: string;
  choose: (name: string) => void;
  open: boolean;
  toggle: () => void;
}) {
  const strip = useRef<HTMLDivElement>(null);
  const [edges, setEdges] = useState({ left: false, right: false });
  function measure() {
    const el = strip.current!;
    setEdges({
      left: el.scrollLeft > 1,
      right: el.scrollWidth - el.scrollLeft > el.clientWidth + 1,
    });
  }
  useLayoutEffect(() => {
    const observer = new ResizeObserver(measure);
    observer.observe(strip.current!);
    return () => observer.disconnect();
  }, []);
  useLayoutEffect(() => {
    strip.current
      ?.querySelector("[aria-current=page]")
      ?.scrollIntoView({ block: "nearest", inline: "nearest" });
  }, [active, open]);
  function move(n: number) {
    const el = strip.current!;
    el.scrollBy({ left: el.clientWidth * n });
  }
  const overflow = edges.left || edges.right;
  return (
    <div className="fileStrip">
      <button
        className="browseFiles"
        aria-label="Browse files and knowledge"
        title="Browse files and knowledge"
        aria-expanded={open}
        onClick={toggle}
      >
        <PanelLeft />
        Browse
      </button>
      <div
        className="fileNames"
        ref={strip}
        onScroll={measure}
        onKeyDown={(e) => {
          const n = e.key === "ArrowRight" ? 1 : e.key === "ArrowLeft" ? -1 : 0;
          if (!n) return;
          e.preventDefault();
          const buttons = Array.from(
            e.currentTarget.querySelectorAll("button"),
          );
          const next =
            buttons[
              (buttons.indexOf(e.target as HTMLButtonElement) +
                n +
                buttons.length) %
                buttons.length
            ];
          next.focus();
          next.click();
        }}
      >
        {names.map((name) => (
          <button
            key={name}
            aria-label={name}
            aria-current={active === name ? "page" : undefined}
            onClick={() => choose(name)}
          >
            {name.slice(0, -3)}
            <span>.md</span>
          </button>
        ))}
      </div>
      {overflow && (
        <>
          <button
            disabled={!edges.left}
            aria-label="Earlier files"
            onClick={() => move(-1)}
          >
            <ChevronLeft />
          </button>
          <button
            disabled={!edges.right}
            aria-label="Later files"
            onClick={() => move(1)}
          >
            <ChevronRight />
          </button>
        </>
      )}
    </div>
  );
}
export function ResizeProfile({
  width,
  setWidth,
}: {
  width: number | null;
  setWidth: (width: number | null) => void;
}) {
  const handle = useRef<HTMLDivElement>(null);
  const [available, setAvailable] = useState(0);
  const start = useRef({ x: 0, width: 0 });
  useLayoutEffect(() => {
    const el = handle.current!.parentElement!;
    function measure() {
      setAvailable(
        Math.floor(
          el.clientWidth + el.previousElementSibling!.clientWidth - 340,
        ),
      );
    }
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    observer.observe(el.previousElementSibling!);
    measure();
    return () => observer.disconnect();
  }, []);
  const min = 460,
    max = Math.max(min, available);
  const size = Math.min(max, Math.max(min, width ?? window.innerWidth * 0.5));
  useLayoutEffect(() => {
    handle.current!.parentElement!.style.setProperty(
      "--workspace-width",
      size + "px",
    );
  }, [size]);
  const resize = (value: number) =>
    setWidth(Math.min(max, Math.max(min, value)));
  return (
    <div
      ref={handle}
      role="separator"
      tabIndex={0}
      aria-label="Resize workspace"
      aria-orientation="vertical"
      aria-valuemin={min}
      aria-valuenow={Math.round(size)}
      aria-valuemax={max}
      className="workspaceHandle"
      title="Drag to resize · Double-click to reset"
      onDoubleClick={() => setWidth(null)}
      onPointerDown={(e) => {
        if (e.button !== 0) return;
        e.currentTarget.setPointerCapture(e.pointerId);
        start.current = { x: e.clientX, width: size };
      }}
      onPointerMove={(e) => {
        if (e.currentTarget.hasPointerCapture(e.pointerId))
          resize(start.current.width + start.current.x - e.clientX);
      }}
      onKeyDown={(e) => {
        const next = {
          ArrowLeft: size + 24,
          ArrowRight: size - 24,
          Home: min,
          End: max,
        }[e.key];
        if (next !== undefined) {
          e.preventDefault();
          resize(next);
        }
      }}
    />
  );
}
