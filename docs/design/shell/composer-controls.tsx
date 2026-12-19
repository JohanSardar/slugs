import { useState, useEffect, useRef, type ReactNode } from "react";
import { IconButton } from "@ghoul/ui";
import {
  ArrowUp,
  Plus,
  Paperclip,
  Quote,
  ChevronDown,
  Check,
  ChevronRight,
  Settings2,
  Library,
  ShieldCheck,
  Cpu,
  Brain,
  Laptop,
  Cloud,
  Server,
  Maximize2,
  Minimize2,
  ArrowLeft,
  type LucideIcon,
} from "lucide-react";
import "./composer-controls.css";

export const layouts = ["Minimal", "Contextual", "Power"] as const;
type Layout = (typeof layouts)[number];
export const devices = [
  "MacBook Pro",
  "Cloud VPS",
  "Home server",
  "This device",
];
export const models = ["GPT", "Sonnet", "Local", "Default"];
export function deviceIcon(device: string) {
  return device === "Cloud VPS"
    ? Cloud
    : device === "Home server"
      ? Server
      : Laptop;
}
type Setting = "device" | "approval" | "model" | "reasoning";
export type Preferences = Record<Setting, string>;
type Menu = Setting | "more";
export function ComposerControls({
  pins,
  layout,
  values,
  configure,
  pick,
  library,
  attach,
  ready,
  children,
  hasSources,
  focus,
  thread,
}: {
  pins: string[];
  layout: Layout;
  values: Preferences;
  configure: (key: Setting, value: string) => void;
  pick?: () => void;
  library: () => void;
  attach: (files: FileList | null) => void;
  ready: boolean;
  children: ReactNode;
  hasSources: boolean;
  focus: () => void;
  thread: number;
}) {
  const [menu, setMenu] = useState<Menu | null>(null);
  const [wide, setWide] = useState(false);
  const chooser = useRef<HTMLInputElement>(null);
  const popup = useRef<HTMLDivElement>(null);
  const origin = useRef<HTMLButtonElement | null>(null);
  const power = layout === "Power",
    minimal = layout === "Minimal";
  const pinned = (key: string) => layout === "Contextual" && pins.includes(key);
  const rail = power || ["Computer", "Library", "Approval mode"].some(pinned);
  const settings: Record<Setting, [string, LucideIcon, string[]]> = {
    device: ["Computer", deviceIcon(values.device), devices],
    approval: ["Approval mode", ShieldCheck, ["Auto", "Ask", "Full access"]],
    model: ["Model", Cpu, models],
    reasoning: ["Reasoning", Brain, ["Low", "Medium", "High"]],
  };
  useEffect(() => {
    setMenu(null);
    setWide(false);
  }, [layout, thread]);
  useEffect(() => {
    if (!menu) return;
    const pane = popup.current!;
    const anchor = origin.current!;
    function position() {
      const rect = anchor.getBoundingClientRect();
      const base = pane.offsetParent!.getBoundingClientRect();
      pane.style.left =
        Math.max(8, Math.min(rect.left, innerWidth - pane.offsetWidth - 8)) -
        base.left +
        "px";
      pane.style.bottom = base.bottom - rect.top + 6 + "px";
      pane.style.maxHeight = Math.max(0, rect.top - 16) + "px";
    }
    position();
    (
      pane.querySelector<HTMLButtonElement>("button[aria-pressed=true]") ??
      pane.querySelector("button")
    )?.focus({ preventScroll: true });
    function dismiss(e: Event) {
      if (
        !pane.contains(e.target as Node) &&
        !anchor.contains(e.target as Node)
      )
        setMenu(null);
    }
    window.addEventListener("pointerdown", dismiss);
    window.addEventListener("focusin", dismiss);
    window.addEventListener("resize", position);
    return () => {
      window.removeEventListener("pointerdown", dismiss);
      window.removeEventListener("focusin", dismiss);
      window.removeEventListener("resize", position);
    };
  }, [menu]);
  function control(key: Menu, Icon: LucideIcon, label: string, text?: string) {
    return (
      <button
        className="ctl"
        type="button"
        aria-label={label}
        title={label + (text ? " · " + text : "")}
        aria-expanded={menu === key}
        onClick={(e) => {
          origin.current = e.currentTarget;
          setMenu(menu === key ? null : key);
        }}
      >
        <Icon />
        {text && (
          <>
            <span>{text}</span>
            <ChevronDown className="down" />
          </>
        )}
      </button>
    );
  }
  function setting(key: Setting) {
    const [label, Icon] = settings[key];
    return control(key, Icon, label, values[key]);
  }
  function action(
    Icon: LucideIcon,
    label: string,
    run: () => void,
    text?: string,
  ) {
    return (
      <button
        className="ctl"
        type="button"
        aria-label={label}
        title={label}
        onClick={() => {
          setMenu(null);
          run();
        }}
      >
        <Icon />
        {text && <span>{text}</span>}
      </button>
    );
  }
  const upload = () => chooser.current?.click();
  function expand() {
    setWide(!wide);
    focus();
  }
  const expandButton = (withLabel = false) =>
    action(
      wide ? Minimize2 : Maximize2,
      wide ? "Collapse editor" : "Expand editor",
      expand,
      withLabel ? (wide ? "Collapse editor" : "Expand editor") : undefined,
    );
  const reference = pick && action(Quote, "Reference a chat item", pick);
  return (
    <div
      className="writing"
      data-composer={layout}
      data-expanded={wide}
      onKeyDown={(e) => {
        if (e.key === "Escape") {
          if (menu) {
            setMenu(null);
            origin.current?.focus();
          } else if (wide) expand();
        }
        if ((e.metaKey || e.ctrlKey) && e.key === "/") {
          e.preventDefault();
          e.currentTarget
            .querySelector<HTMLButtonElement>('[aria-label="Composer options"]')
            ?.click();
        }
      }}
    >
      <input
        hidden
        ref={chooser}
        multiple
        type="file"
        onChange={(e) => {
          attach(e.target.files);
          e.target.value = "";
        }}
      />
      {rail && (
        <div className="controlRail">
          {(power || pinned("Computer")) && setting("device")}
          {(power || pinned("Library")) &&
            action(Library, "Library", library, "Library")}
          {(power || pinned("Approval mode")) && setting("approval")}
          <span className="end" />
          {power && reference}
          {power && expandButton()}
        </div>
      )}
      <div className="compose">
        {children}
        <div className="line">
          {control("more", power ? Settings2 : Plus, "Composer options")}
          {!minimal && action(Paperclip, "Attach files", upload)}
          {layout === "Contextual" && (
            <>
              {pick &&
                action(
                  Quote,
                  "Reference a chat item",
                  pick,
                  hasSources ? "Add source" : undefined,
                )}
              {!hasSources &&
                !pinned("Library") &&
                action(Library, "Library", library)}
            </>
          )}
          <span className="end" />
          {(power || pinned("Reasoning")) && setting("reasoning")}
          {setting("model")}
          {layout === "Contextual" && expandButton()}
          <IconButton
            label="Send preview message"
            type="submit"
            disabled={!ready}
          >
            <ArrowUp />
          </IconButton>
        </div>
      </div>
      {menu && (
        <div
          className="writingMenu"
          role="group"
          aria-label={menu === "more" ? "Composer options" : settings[menu][0]}
          ref={popup}
          onKeyDown={(e) => {
            if (!["ArrowDown", "ArrowUp"].includes(e.key)) return;
            e.preventDefault();
            const buttons = Array.from(
              e.currentTarget.querySelectorAll("button"),
            );
            buttons[
              (buttons.indexOf(document.activeElement as HTMLButtonElement) +
                (e.key === "ArrowDown" ? 1 : -1) +
                buttons.length) %
                buttons.length
            ].focus();
          }}
        >
          {menu === "more" ? (
            <>
              {action(Paperclip, "Attach files", upload, "Attach files")}
              {pick &&
                action(Quote, "Reference a chat item", pick, "Reference chat")}
              {action(Library, "Library", library, "Library")}
              {expandButton(true)}
              <hr />
              {(Object.keys(settings) as Setting[]).map((key) => {
                const [label, Icon] = settings[key];
                return (
                  <button key={key} type="button" onClick={() => setMenu(key)}>
                    <Icon />
                    {label}
                    <span className="end">{values[key]}</span>
                    <ChevronRight />
                  </button>
                );
              })}
            </>
          ) : (
            <>
              <button type="button" onClick={() => setMenu("more")}>
                <ArrowLeft />
                {settings[menu][0]}
              </button>
              <hr />
              {settings[menu][2].map((value) => (
                <button
                  key={value}
                  type="button"
                  aria-pressed={values[menu] === value}
                  onClick={() => {
                    configure(menu, value);
                    setMenu(null);
                    focus();
                  }}
                >
                  {value}
                  {values[menu] === value && <Check className="end" />}
                </button>
              ))}
            </>
          )}
        </div>
      )}
    </div>
  );
}
