import { FileStrip, MarkdownView, ResizeProfile } from "./file-strip";
import { useState, useRef, useLayoutEffect, type ReactNode } from "react";
import {
  ArrowLeft,
  Eye,
  Pencil,
  ChevronRight,
  Settings2,
  X,
  Clock3,
  Laptop,
  AudioLines,
  Plane,
  BookOpen,
  Brain,
  FileText,
  History,
  Terminal,
  Command,
  ShieldCheck,
  Boxes,
  SlidersHorizontal,
  CalendarDays,
  Mail,
  MessageCircle,
  Check,
  RotateCcw,
  type LucideIcon,
} from "lucide-react";
import { Atlas } from "./examples";

export const profiles = ["Profile", "Inspector", "Adaptive"] as const;
const tabs = ["Activity", "Library", "Mind", "Setup"] as const;
type Tab = (typeof tabs)[number];
const docs = {
  "SOUL.md":
    "# Personality\n\nBe curious, direct and warm. Use ordinary language and lead with the answer.\n\n# Initiative\n\nWhen a plan changes, tell me what changed and why it matters. Ask before booking anything.",
  "AGENTS.md":
    "# Working together\n\nStay available while searches run. Bring questions from helpers back to me in this chat.",
  "USER.md":
    "# Travel preferences\n\nI like quiet places, mountain views and time to explore on foot.",
  "MEMORY.md":
    "# Japan in bloom\n\nReturn flight from Haneda on April 7. Spend two nights near Lake Kawaguchi.",
  "TOOLS.md":
    "# Travel tools\n\nCheck the calendar for conflicts and use the original confirmation email for flight details.",
  "HEARTBEAT.md":
    "# Check-ins\n\nIf a flight changes, compare it with the itinerary before sending an update.",
};
type Doc = keyof typeof docs;
const files = Object.keys(docs) as Doc[];
const facts: Record<string, string[][]> = {
  Memory: [
    ["Quiet stays near the mountains", "Japan in bloom"],
    ["Flight home on April 7", "Gmail · Flight confirmation"],
  ],
  Skills: [
    ["Travel planning", "Rail, hotel and route comparisons"],
    ["Document review", "Compare versions and summarize edits"],
  ],
  Connections: [
    ["Gmail", "Read confirmations"],
    ["Calendar", "Read events"],
  ],
  Access: [
    ["Read flight confirmations", "Allowed"],
    ["Send an email", "Ask first"],
    ["Reserve a hotel", "Ask first"],
    ["Read Nova’s memory", "No access"],
  ],
  Communication: [
    ["Chat", "Rinkie"],
    ["Voice", "Use the voice selector in Activity"],
    ["Updates", "In the originating conversation"],
  ],
};
export function useProfile() {
  const params = new URLSearchParams(location.search);
  const [mode, change] = useState<(typeof profiles)[number]>(
    () => profiles.find((x) => x === params.get("profile")) ?? "Inspector",
  );
  const [tab, setTab] = useState<Tab>(
    () => tabs.find((x) => x === params.get("tab")) ?? "Activity",
  );
  const [page, view] = useState("");
  const [width, setWidth] = useState<number | null>(null);
  const [enabled, enable] = useState(true);
  const [routine, write] = useState(
    "Check the price of my return flight from Tokyo. Tell me if the fare drops.",
  );
  const [voice, speak] = useState("Liora");
  const [versions, revise] = useState([docs]);
  const saved = versions[0];
  const [draft, edit] = useState(docs);
  function go(next: Tab) {
    setTab(next);
    view("");
  }
  return {
    width,
    setWidth,
    mode,
    change,
    tab,
    go,
    page,
    view,
    enabled,
    enable,
    routine,
    write,
    voice,
    speak,
    versions,
    saved,
    revise,
    draft,
    edit,
  };
}
export function RinkProfile({
  profile: p,
  compact,
  children,
  close,
  open,
  device,
  model,
  approval,
}: {
  compact: boolean;
  profile: ReturnType<typeof useProfile>;
  children: ReactNode;
  close: () => void;
  open: (v: string) => void;
  device: string;
  model: string;
  approval: string;
}) {
  const adaptive = p.mode === "Inspector" || p.mode === "Adaptive";
  const wide = adaptive && !compact && (p.tab === "Mind" || p.tab === "Setup");
  const file = files.includes(p.page as Doc)
    ? (p.page as Doc)
    : wide && p.tab === "Mind" && !p.page
      ? "SOUL.md"
      : null;
  const [browse, setBrowse] = useState(false);
  const [read, setRead] = useState(false);
  const editor = useRef<HTMLTextAreaElement>(null);
  const positions = useRef(
    new Map<Doc, { top: number; start: number; end: number }>(),
  );
  useLayoutEffect(() => {
    const el = editor.current;
    if (!el || !file) return;
    const last = positions.current.get(file);
    if (last) {
      el.setSelectionRange(last.start, last.end);
      el.scrollTop = last.top;
    }
  }, [file, read]);
  function remember(el: HTMLTextAreaElement) {
    if (file)
      positions.current.set(file, {
        start: el.selectionStart,
        end: el.selectionEnd,
        top: el.scrollTop,
      });
  }
  useLayoutEffect(() => {
    setBrowse(false);
    setRead(false);
  }, [p.tab, wide]);
  const strip = wide && p.tab === "Mind";
  function save() {
    if (file && p.draft[file] !== p.saved[file])
      p.revise([{ ...p.saved, [file]: p.draft[file] }, ...p.versions]);
  }
  const title = file ?? (p.page || (wide ? "Intelligence" : ""));
  const showNavigator = !title || (wide && (!file || browse));
  const nav = (
    name: string,
    Icon: LucideIcon,
    value = "",
    action = () => p.view(name),
  ) => (
    <button
      type="button"
      className="profileRow"
      aria-current={name === title ? "page" : undefined}
      key={name}
      onClick={() => {
        action();
        setBrowse(false);
      }}
    >
      <Icon />
      <span>{name}</span>
      {value && <small>{value}</small>}
      <ChevronRight />
    </button>
  );
  const group = (label: string) => <h4>{label}</h4>;
  const voice = (
    <label className="profileRow">
      <AudioLines />
      Voice
      <select
        aria-label="Voice"
        value={p.voice}
        onChange={(e) => p.speak(e.target.value)}
      >
        {["Liora", "Jun", "Iris", "Theo"].map((v) => (
          <option key={v}>{v}</option>
        ))}
      </select>
    </label>
  );
  const routine = (
    <div className="routineLine">
      {title === "Watch return fare" ? (
        <span className="profileRow">
          <Clock3 /> {p.enabled ? "Enabled" : "Paused"}
        </span>
      ) : (
        nav("Watch return fare", Clock3)
      )}
      <button
        role="switch"
        aria-label="Watch return fare"
        aria-checked={p.enabled}
        onClick={() => p.enable(!p.enabled)}
      />
    </div>
  );
  const mind = (
    <>
      {group("Instructions")}
      {files.map((f) => nav(f, FileText))}
      {group("Knowledge")}
      {nav("Memory", Brain)}
      {nav("Skills", Command)}
      {nav("Current context", Terminal)}
      {nav("Change history", History)}
    </>
  );
  const setup = (
    <>
      {group("Configuration")}
      {nav("Intelligence", SlidersHorizontal, wide ? "" : model)}
      {nav("Connections", Boxes)}
      {nav("Access", ShieldCheck)}
      {nav("Communication", MessageCircle)}
      {nav("Computer", Laptop, wide ? "" : device, () => open("Computer"))}
      {voice}
    </>
  );
  const home =
    p.tab === "Activity" ? (
      <>
        {group("Current work")}
        {children}
        {group("Routines")}
        {routine}
        <div className="routineTime">
          {p.enabled ? "Every day at 8:00 AM" : "Paused"}
        </div>
        {group("Computer")}
        {nav(device, Laptop, "Browser", () => open("Computer"))}
        {p.mode === "Profile" ? (
          <>
            {group("Voice chat")}
            {voice}
          </>
        ) : (
          voice
        )}
        {p.mode === "Inspector" && (
          <>
            {group("Quick access")}
            {nav("SOUL.md", FileText, "Personality", () => {
              p.go("Mind");
              p.view("SOUL.md");
            })}
            {nav("Current context", Terminal, "", () => {
              p.go("Mind");
              p.view("Current context");
            })}
          </>
        )}
      </>
    ) : p.tab === "Library" ? (
      <>
        {group("Travel")}
        {nav("Japan in bloom", Plane, "Itinerary", () =>
          open("Japan in bloom"),
        )}
        {nav("Flight confirmation", Mail)}
        {nav("Trip dates", CalendarDays)}
        {group("All files")}
        {nav("Open Library", BookOpen, "", () => open("Library"))}
      </>
    ) : p.tab === "Mind" ? (
      mind
    ) : (
      setup
    );
  function info(items: string[][]) {
    return (
      <dl>
        {items.map(([key, value]) => (
          <div key={key}>
            <dt>{key}</dt>
            <dd>{value}</dd>
          </div>
        ))}
      </dl>
    );
  }
  const changed = files.filter((f) => p.saved[f] !== docs[f]);
  const details = file ? (
    <>
      {read ? (
        <MarkdownView source={p.draft[file]} />
      ) : (
        <textarea
          ref={editor}
          onScroll={(e) => remember(e.currentTarget)}
          onSelect={(e) => remember(e.currentTarget)}
          onBlur={(e) => remember(e.currentTarget)}
          spellCheck="false"
          aria-label={file}
          value={p.draft[file]}
          onChange={(e) => p.edit({ ...p.draft, [file]: e.target.value })}
        />
      )}
      <div className="profileActions">
        <button className="readToggle" onClick={() => setRead(!read)}>
          {read ? (
            <>
              <Pencil />
              Edit
            </>
          ) : (
            <>
              <Eye />
              Read
            </>
          )}
        </button>
        <button
          disabled={p.draft[file] === p.saved[file]}
          onClick={() => p.edit({ ...p.draft, [file]: p.saved[file] })}
        >
          Discard
        </button>
        <button disabled={p.draft[file] === p.saved[file]} onClick={save}>
          <Check />
          Save in preview
        </button>
      </div>
    </>
  ) : title === "Watch return fare" ? (
    <>
      {routine}
      <textarea
        aria-label="Routine instructions"
        value={p.routine}
        onChange={(e) => p.write(e.target.value)}
      />
      {info([
        ["Schedule", "Daily at 8:00 AM"],
        ["Last check", "Today at 8:00 AM · No fare change"],
        ["Next check", p.enabled ? "Tomorrow at 8:00 AM" : "Paused"],
        ["Source", "Gmail · Flight confirmation"],
      ])}
    </>
  ) : title === "Current context" ? (
    <>
      {info([
        ["Model", model],
        ["Conversation", "Japan in bloom"],
        ["Sources", "Gmail, Calendar"],
        ["Computer", device],
      ])}
      {group("Instructions")}
      {files.map((f) => (
        <details key={f}>
          <summary>{f}</summary>
          <pre>{p.saved[f]}</pre>
        </details>
      ))}
    </>
  ) : title === "Change history" ? (
    <>
      {p.versions.length === 1 ? (
        <p>No edits in this preview yet.</p>
      ) : (
        p.versions.slice(0, -1).map((version, i) => {
          const f = files.find(
            (key) => version[key] !== p.versions[i + 1][key],
          )!;
          return (
            <div key={i}>
              <b>{f}</b>
              <pre>{version[f]}</pre>
              <button
                className="profileRow"
                disabled={version[f] === p.saved[f]}
                onClick={() => {
                  p.edit({ ...p.draft, [f]: version[f] });
                  p.view(f);
                }}
              >
                <RotateCcw />
                Load into editor
              </button>
            </div>
          );
        })
      )}
      {changed.map((f) => (
        <button
          key={f}
          className="profileRow"
          onClick={() => {
            p.edit({ ...p.draft, [f]: docs[f] });
            p.view(f);
          }}
        >
          <RotateCcw />
          Original {f}
        </button>
      ))}
    </>
  ) : (
    info(
      facts[title] ??
        (title === "Intelligence"
          ? [
              ["Model", model],
              ["Harness", "Pi"],
              ["Approval mode", approval],
              ["Computer", device],
            ]
          : title === "Flight confirmation"
            ? [["Tokyo to Chicago", "Haneda · April 7 at 5:20 PM"]]
            : [["Calendar", "April 1–7 · Japan in bloom"]]),
    )
  );
  return (
    <section
      className="workArea rinkProfile"
      data-profile={p.mode}
      data-wide={wide}
      data-file={!!file}
      onKeyDown={(e) => {
        if (file && (e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "s") {
          e.preventDefault();
          save();
        }
      }}
      aria-label="Atlas profile"
    >
      {wide && <ResizeProfile width={p.width} setWidth={p.setWidth} />}
      <div className="profileHead">
        <button aria-label="Atlas settings" onClick={() => p.go("Setup")}>
          <Settings2 />
        </button>
        <div className="profileIdentity">
          <Atlas />
          <b>Atlas</b>
        </div>
        <button aria-label="Hide work" onClick={close}>
          <X />
        </button>
      </div>
      <nav aria-label="Atlas profile tabs">
        {tabs.map((t) => (
          <button key={t} aria-pressed={t === p.tab} onClick={() => p.go(t)}>
            {t}
          </button>
        ))}
      </nav>
      {strip && (
        <FileStrip
          names={files}
          active={title}
          choose={(name) => {
            p.view(name);
            setBrowse(false);
          }}
          open={showNavigator}
          toggle={() => {
            if (!file) p.view("SOUL.md");
            setBrowse(!showNavigator);
          }}
        />
      )}
      <div className="profileBody" data-navigator={showNavigator}>
        {showNavigator && <div className="profileHome">{home}</div>}
        {title && (
          <div className="profileDetail" key={title}>
            {!(wide && file) && (
              <div className="detailTitle">
                {!wide && (
                  <button
                    aria-label={"Back to " + p.tab}
                    onClick={() => p.view("")}
                  >
                    <ArrowLeft />
                  </button>
                )}
                <b>{title}</b>
              </div>
            )}
            {details}
          </div>
        )}
      </div>
    </section>
  );
}
