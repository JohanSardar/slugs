import { Mark } from "./mark";
import { tourNames, useTour } from "./tour";
import {
  RichReply,
  responses,
  initialResponse,
  type ResponseStyle,
} from "./rich";
import { actionModes, useInteractions } from "./interactions";
import type { Citation } from "./composer";
import {
  ParallelPane,
  TopicTabs,
  arrangements,
  initialArrangement,
  type Arrangement,
} from "./parallel";
import { useProfile, profiles, RinkProfile } from "./profile";
import "./profile.css";
import {
  WorkLinks,
  activityLayouts,
  useActivity,
  ActivityView,
  jobs,
} from "./activity";
import {
  ComposerControls,
  layouts as composerLayouts,
  devices,
  models,
  deviceIcon,
  type Preferences,
} from "./composer-controls";
import { useState, useRef, useEffect, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { Button, IconButton, TextField } from "@ghoul/ui";
import {
  MessagesSquare,
  Sun,
  Moon,
  Check,
  Search,
  Activity,
  Library,
  Monitor,
  PanelLeft,
  ChevronRight,
  ChevronDown,
  X,
  SquarePen,
  MessageSquare,
  Mail,
  CalendarDays,
  Presentation,
  ChartNoAxesColumn,
  FileText,
  Cpu,
  ArrowUpRight,
  Settings2,
  Globe,
  MapPin,
  Plane,
  Palette,
  Image as Photo,
  type LucideIcon,
} from "lucide-react";
import "@ghoul/ui/style.css";
import "./style.css";
import { Atlas, useExamples, exampleNames } from "./examples";
import gmail from "./images/gmail.webp";
import calendar from "./images/calendar.webp";
import kyoto from "./images/kyoto.webp";
import tokyo from "./images/tokyo.webp";
import fuji from "./images/fuji.webp";
import notion from "./images/notion.svg";
import linear from "./images/linear.svg";
import github from "./images/github.svg";

import { linkedThread, useReferences } from "./references";
import { Fold, Journey } from "./scenes";
const layouts = ["Inline", "Journal", "Split"];
const study = new URLSearchParams(location.search).get("chat");
const lookups = [
  {
    icon: gmail,
    app: "Gmail",
    result: "Found your return flight",
    title: "Flight confirmation · Tokyo to Chicago",
    detail:
      "April 7 · 5:20 PM from Haneda. Leave the afternoon free for the airport.",
  },
  {
    icon: calendar,
    app: "Calendar",
    result: "Checked April 1–7",
    title: "Personal calendar · April 1–7",
    detail: "No conflicting events. Nothing was added to your calendar.",
  },
];
const legacyStyles = ["Neutral", "Atmospheric", "Colorful"];
const scenes = ["Apricot", "Graphite", "Alpine"];
const styles = [...legacyStyles, ...scenes];
const rowViews = ["Compact", "Device", "Details", "Focus"];
const sidebarIcons = ["All", "Rink marks", "Text only", "Tools"];
const sidebarSpacing = ["Compact", "Tight", "Relaxed"];
const rinks = ["Atlas", "Nova", "Echo"];
const places = [
  {
    city: "Kyoto",
    src: kyoto,
    dates: "Apr 1 – 3",
    plan: "Walk the lantern-lined streets of Higashiyama at dusk. Start the next morning at the Philosopher’s Path.",
  },
  {
    city: "Fuji",
    src: fuji,
    dates: "Apr 4 – 5",
    plan: "Take the train to Mishima and transfer to a bus for Lake Kawaguchi. Leave the morning free for mountain views.",
  },
  {
    city: "Tokyo",
    src: tokyo,
    dates: "Apr 6 – 7",
    plan: "Explore Nakameguro, follow the river under the blossoms and stop for dinner in Daikanyama.",
  },
];
const prompts = [
  "Check my flights and calendar, then plan a week in Japan. I’d love a couple of quiet days near the mountains.",
  "Where did I spend my time this week?",
  "What should I pack for the trip?",
];
const answers = [
  "Your flight leaves Haneda at 5:20 PM on April 7. I’d start in Kyoto, spend two quiet nights by Lake Kawaguchi, then finish in Tokyo so you’re close to the airport.",
  "Most of your time went into planning and writing. Here’s the breakdown across your connected apps.",
  "Pack light layers for the cities and a warmer jacket for the lake. Here’s what I’d bring for the trip.",
];

const nav: [string, LucideIcon][] = [
  ["Search", Search],
  ["Activity", Activity],
  ["Library", Library],
  ["Computer", Monitor],
];
const sources = [
  ["Notion", notion, "Writing", "4h 28m"],
  ["Linear", linear, "Planning", "3h 24m"],
  ["GitHub", github, "Code", "2h 10m"],
];
const items = [
  "Light rain jacket",
  "Comfortable walking shoes",
  "Warm layer for Fuji",
  "Travel adapter",
];
function Tool({
  name,
  icon: Icon,
  action,
}: {
  name: string;
  icon: LucideIcon;
  action: () => void;
}) {
  return (
    <IconButton label={name} title={name} variant="quiet" onClick={action}>
      <Icon />
    </IconButton>
  );
}
function Halftone() {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const canvas = ref.current!;
    const ctx = canvas.getContext("2d")!;
    const observer = new ResizeObserver(() => {
      const w = canvas.clientWidth,
        h = canvas.clientHeight,
        d = devicePixelRatio;
      canvas.width = w * d;
      canvas.height = h * d;
      ctx.scale(d, d);
      ctx.fillStyle = "#fff";
      for (let x = 2; x < w; x += 5) {
        const u = x / w;
        for (let y = 2; y < h; y += 5) {
          const v = y / h;
          const wave =
            Math.cos(10 * u + 4 * v + Math.sin(13 * v)) * 0.12 +
            Math.sin(u * 18 - 4 * v) * 0.052;
          const intensity = Math.max(
            0,
            Math.min(1, 1 - v * 1.28 + wave + Math.sin(24 * v + 5 * u) * 0.09),
          );
          if (!intensity) continue;
          ctx.globalAlpha = Math.min(1, intensity * 2);
          ctx.beginPath();
          ctx.arc(x, y, 1.75 * Math.sqrt(intensity), 0, Math.PI * 2);
          ctx.fill();
        }
      }
    });
    observer.observe(canvas);
    return () => observer.disconnect();
  }, []);
  return <canvas ref={ref} className="halftone" aria-hidden="true" />;
}
const titles = ["Japan in bloom", "Weekly app usage", "Spring packing list"];
function App() {
  const [rich, setRich] = useState<ResponseStyle>(initialResponse);
  const start = location.hash
    ? styles.indexOf(location.hash.slice(1))
    : styles.indexOf("Apricot");
  const [composerLayout, changeComposer] = useState<
    (typeof composerLayouts)[number]
  >(
    () =>
      composerLayouts.find(
        (v) => v === new URLSearchParams(location.search).get("composer"),
      ) ?? "Contextual",
  );
  const [icons, setIcons] = useState(sidebarIcons[0]);
  const [rowView, setRowView] = useState("Focus");
  const tools = icons === "All" || icons === "Tools";
  const marks = icons === "All" || icons === "Rink marks";
  const [choices, setChoices] = useState<Record<number, Partial<Preferences>>>(
    {},
  );
  const deviceFor = (i: number) => choices[i]?.device ?? devices[owners[i]];
  const modelFor = (i: number) => choices[i]?.model ?? models[owners[i]];
  function configure(key: keyof Preferences, value: string) {
    setChoices((prev) => ({
      ...prev,
      [thread]: { ...prev[thread], [key]: value },
    }));
  }
  const [spacing, setSpacing] = useState(sidebarSpacing[0]);
  const originals = useExamples();
  const tourStart = rinks.length + 1 + originals.length;
  const tourIndex = tourNames.indexOf(
    new URLSearchParams(location.search).get("tour") ?? "",
  );
  const firstExample = rinks.length + 1;
  const [owners, addOwner] = useState([
    0,
    1,
    2,
    0,
    ...[...exampleNames, ...tourNames].map(() => 0),
  ]);
  const [thread, enter] = useState(
    Number.isInteger(linkedThread) &&
      linkedThread >= 0 &&
      linkedThread < owners.length
      ? linkedThread
      : tourIndex >= 0
        ? tourStart + tourIndex
        : initialArrangement ||
            (study && layouts.includes(study)) ||
            initialResponse !== "Original" ||
            new URLSearchParams(location.search).has("actions") ||
            new URLSearchParams(location.search).has("activity") ||
            new URLSearchParams(location.search).has("profile")
          ? 0
          : 3,
  );
  const [layout, setLayout] = useState(
    study && layouts.includes(study) ? study : "Journal",
  );

  const [source, inspect] = useState<number | null>(null);
  const rink = owners[thread],
    fresh = thread >= rinks.length;
  const [mode, change] = useState(Math.max(0, start)),
    [dark, setDark] = useState(
      ["Atmospheric", "Graphite"].includes(styles[start]),
    );
  const [overlay, setOverlay] = useState(() => innerWidth < 1060);
  const [panel, setPanel] = useState(""),
    [mobile, setMobile] = useState(
      () => matchMedia("(max-width:620px)").matches,
    ),
    [navOpen, showNav] = useState(!mobile);
  const [messages, update] = useState<string[][]>(() => owners.map(() => []));
  const activity = useActivity();
  const profile = useProfile();
  const { expanded, toggle, job, watch, running } = activity;
  const [arrangement, arrange] = useState<Arrangement>(
    initialArrangement ?? "Side",
  );
  const [parallel, setParallel] = useState(!!initialArrangement);
  const [topic, selectTopic] = useState(initialArrangement ? 0 : -1);
  const inTrip = thread === 0 && parallel;
  const showParallel = inTrip && !panel;
  function openTopic(index: number) {
    setPanel("");
    setParallel(true);
    selectTopic(index);
    if (mobile) showNav(false);
  }
  function closeParallel() {
    setParallel(false);
  }
  const branches = activity.layout === "Branches";
  const sideVisible =
    thread === 0 &&
    expanded &&
    !panel &&
    (!branches || navOpen) &&
    (!inTrip || (arrangement === "Tabs" && !overlay));
  const floating = sideVisible && !branches && overlay;
  function showWork(visible: boolean) {
    if (visible) {
      profile.go("Activity");
      closeParallel();
    }
    toggle(visible);
    if (branches) {
      if (visible || mobile) showNav(visible);
    }
  }
  const control = activity.held === job;
  const [pins, pin] = useState<string[]>([]);
  const [picked, pick] = useState(0),
    [done, tick] = useState([false, true, false, false]);
  const [query, find] = useState("");
  const [photo, wallpaper] = useState("");
  const chat = useRef<HTMLDivElement>(null),
    input = useRef<HTMLDivElement>(null),
    close = useRef<HTMLButtonElement>(null);
  const name = rinks[rink];
  const refs = useReferences(
    thread,
    chat,
    input,
    thread - tourStart === 5 ? "Trip group" : name,
    (key) => {
      if (key.startsWith("topic-")) {
        openTopic(Number(key.slice(6)));
        return true;
      }
      if (jobs.includes(key)) {
        const index = jobs.indexOf(key);
        showWork(true);
        watch(index);
        activity.inspect(index);
        return true;
      }
      const index = lookups.findIndex((item) => item.app === key);
      if (index >= 0) inspect(index);
    },
  );
  const [origins, setOrigins] = useState<
    Record<number, { thread: number; cite: Citation }>
  >({});
  const origin = origins[thread];
  const actions = useInteractions(
    thread,
    chat,
    refs,
    (cite) => {
      const next = owners.length;
      setOrigins({ ...origins, [next]: { thread, cite } });
      addOwner([...owners, rink]);
      update([...messages, []]);
      go(next);
      requestAnimationFrame(() => refs.focus());
    },
    ({ index }, text) => {
      if (index !== undefined)
        update(setAt(messages, setAt(messages[thread], text, index)));
    },
  );
  const tour = useTour(
    thread - tourStart,
    [
      <Mark key="Atlas" n={0} />,
      <Mark key="Nova" n={1} />,
      <svg
        key="Maya"
        className="mark maya"
        viewBox="0 0 24 24"
        aria-hidden="true"
      >
        <path
          fill="currentColor"
          d="M12 12a5 5 0 1 0 0-10 5 5 0 0 0 0 10M2 22v-2a10 7 0 0 1 20 0v2Z"
        />
      </svg>,
    ],
    (src, caption) =>
      refs.add({
        key: caption,
        label: "Photo",
        alias: "Marked photo",
        text: caption,
        preview: src,
        file: true,
      }),
    open,
    refs.write,
    (key) => {
      const el = chat.current?.querySelector<HTMLElement>(
        '[data-cite="' + CSS.escape(key) + '"]',
      );
      if (el) refs.add(refs.describe(el));
    },
    (key) => actions.saveItem(key),
    (day, text) => refs.add({ key: day, label: day, text }),
  );
  const examples = [...originals, ...tour.examples];
  const example = examples[thread - firstExample];
  useEffect(() => {
    if (tourIndex < 0) return;
    function switchTour(e: MessageEvent) {
      if (e.source !== parent || typeof e.data !== "string") return;
      const n = tourNames.indexOf(e.data);
      if (n >= 0) go(tourStart + n);
    }
    window.addEventListener("message", switchTour);
    return () => window.removeEventListener("message", switchTour);
  }, [mobile, tourIndex]);
  function returnTo(source: { thread: number; cite: Citation }) {
    go(source.thread);
    selectTopic(-1);
    if (arrangement === "Split") setParallel(false);
    requestAnimationFrame(() => refs.jump(source.cite));
  }
  const question = { key: "Question" };
  const promptRevision = actions.revision(question);
  const [tint, setTint] = useState("");
  function open(view: string) {
    setPanel(view);
    find("");
    if (mobile) showNav(false);
    if (view && overlay) toggle(false);
  }
  const [fromPin, setFromPin] = useState(false);
  function go(n: number, pinned = false) {
    setFromPin(pinned);
    enter(n);
    open("");
  }
  function conversationRow(i: number) {
    const owner = owners[i],
      main = i < rinks.length;
    const current = !fromPin && thread === i;
    const detailed = rowView === "Details" || (rowView === "Focus" && current);
    const expanded = detailed || rowView === "Device";
    const topic =
      (origins[i] ? "Side chat · " + origins[i].cite.text : undefined) ??
      examples[i - firstExample]?.name ??
      (main ? titles[i] : messages[i][0] || refs.text(i) || "New chat");
    const label = main
      ? rinks[owner]
      : topic === "New chat"
        ? rinks[owner] + " · New chat"
        : topic;
    const device = deviceFor(i),
      Device = deviceIcon(device);
    const status =
      i === 0
        ? running
          ? running + " running"
          : activity.status
        : messages[i].length
          ? "Sent"
          : main
            ? i === 1
              ? "1h"
              : "2d"
            : refs.text(i)
              ? "Draft"
              : "";
    const ChatIcon =
      mode >= legacyStyles.length
        ? ([Mail, CalendarDays, Plane, Presentation, ChartNoAxesColumn][
            i - firstExample
          ] ?? MessageSquare)
        : MessageSquare;
    const icon = main
      ? marks && <Mark n={owner} />
      : icons === "All" && <ChatIcon />;
    return (
      <button
        key={i}
        className={
          "nav conversation" +
          (expanded ? " expanded" : "") +
          (detailed ? " detailed" : "")
        }
        aria-label={label}
        aria-pressed={!panel && current}
        onClick={() => go(i)}
        title={
          expanded
            ? [rinks[owner], topic, device, modelFor(i), status]
                .filter(Boolean)
                .join(" · ")
            : label
        }
      >
        <span className="row-head">
          {icon}
          <span className="truncate">{detailed ? rinks[owner] : label}</span>
          {expanded && status && <small className="end">{status}</small>}
        </span>
        {detailed && <span className="truncate topic">{topic}</span>}
        {expanded && (
          <span className="row-meta">
            {icons === "All" && <Device />}
            <span className="truncate">{device}</span>
            {detailed && (
              <span className="end">
                {icons === "All" && <Cpu />}
                {modelFor(i)}
              </span>
            )}
          </span>
        )}
      </button>
    );
  }
  function newChat() {
    const empty = owners.findIndex(
      (owner, i) =>
        i >= rinks.length &&
        !origins[i] &&
        !examples[i - firstExample] &&
        owner === rink &&
        !messages[i].length &&
        !refs.text(i),
    );
    if (empty >= 0) {
      go(empty);
      requestAnimationFrame(() => refs.focus());
      return;
    }
    addOwner([...owners, rink]);

    update([...messages, []]);
    go(owners.length);
    requestAnimationFrame(() => refs.focus());
  }
  function choose(i: number) {
    if (mode === i) return;
    change(i);
    setDark(["Atmospheric", "Graphite"].includes(styles[i]));
    wallpaper("");
  }
  function setAt<T>(list: T[], value: T, index = thread) {
    return list.map((v, i) => (index === i ? value : v));
  }
  function send() {
    const line = refs.text(thread);
    if (!line.trim()) return;
    tour.onSend(line);
    refs.commit(messages[thread].length);
    update(setAt(messages, [...messages[thread], line]));
  }
  useEffect(() => {
    const mq = matchMedia("(max-width:620px)"),
      narrow = matchMedia("(max-width:1059px)");
    function modeChange() {
      setOverlay(narrow.matches);
    }
    function resize() {
      setMobile(mq.matches);
      showNav(!mq.matches);
    }
    mq.addEventListener("change", resize);
    narrow.addEventListener("change", modeChange);
    return () => {
      mq.removeEventListener("change", resize);
      narrow.removeEventListener("change", modeChange);
    };
  }, []);
  useEffect(() => {
    if (!photo) return;
    return () => URL.revokeObjectURL(photo);
  }, [photo]);
  useEffect(() => {
    function key(e: KeyboardEvent) {
      if (e.key === "Escape") {
        open("");
        if (mobile) showNav(false);
        if (!panel && floating) toggle(false);
      }
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        open("Search");
      }
    }
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, [mobile, panel, floating]);
  useEffect(() => {
    if (panel && panel !== "Search") close.current?.focus();
  }, [panel]);
  useEffect(() => {
    if (chat.current)
      chat.current.scrollTop = messages[thread].length
        ? chat.current.scrollHeight
        : 0;
  }, [messages[thread].length, thread, pins, composerLayout]);
  useEffect(() => {
    if (rich === "Original" && !panel && thread === 0 && !messages[0].length)
      chat.current
        ?.querySelector(".activityHeadline")
        ?.scrollIntoView({ block: "nearest" });
  }, [panel, thread, messages, activity.layout, rich]);
  function computer(i: number) {
    watch(i);
    if (overlay) showWork(false);
    open("Computer");
  }
  const jobRows = (
    <ActivityView activity={activity} computer={computer} panel />
  );
  const trip =
    mode >= legacyStyles.length ? (
      <Journey places={places} open={() => open("Japan in bloom")} />
    ) : (
      <button
        className="trip"
        data-link=""
        data-cite="Japan in bloom"
        onClick={() => open("Japan in bloom")}
      >
        <div className="photos">
          {places.map((p) => (
            <div key={p.city}>
              <img src={p.src} alt="" />
              <span>{p.city}</span>
            </div>
          ))}
        </div>
        <div className="tripTitle">
          <MapPin className="tripPin" />
          <div>
            Japan in bloom<small>April 1 – 7 · 3 stops</small>
          </div>
          <ArrowUpRight className="end" />
        </div>
      </button>
    );
  const evidence = (
    <div className="evidence">
      {lookups.map(({ icon, app, result, title, detail }, i) => (
        <div
          key={app}
          className="lookup"
          data-link=""
          data-cite={app}
          data-excerpt={result + " · " + detail}
        >
          <button
            aria-expanded={source === i}
            onClick={() => inspect(source === i ? null : i)}
          >
            <img src={icon} alt="" />
            <span>{app}</span>
            <span className="finding">{result}</span>
            {source === i ? <ChevronDown /> : <ChevronRight />}
          </button>
          {source === i && (
            <div className="source">
              {i === 0 && (
                <div className="route">
                  <strong>HND</strong>
                  <span />
                  <Plane />
                  <span />
                  <strong>ORD</strong>
                </div>
              )}
              <b>{title}</b>
              <div>{detail}</div>
            </div>
          )}
        </div>
      ))}
    </div>
  );
  const topicProps = {
    mode: arrangement,
    topic,
    select: openTopic,
    close: closeParallel,
  };
  function quoteTopic(i: number, text: string) {
    if (arrangement === "Tabs") selectTopic(-1);
    else if (arrangement === "Split" || innerWidth <= 920) closeParallel();
    requestAnimationFrame(() =>
      refs.insert([
        {
          key: "topic-" + i,
          label: i ? "Lakeside stays" : "Train options",
          text,
          alias: i ? "North shore" : "Train connection",
        },
      ]),
    );
  }
  const sideWork = (
    <ActivityView
      activity={activity}
      computer={computer}
      close={() => showWork(false)}
      discuss={openTopic}
      reply={(i) => {
        if (overlay) showWork(false);
        if (inTrip && arrangement === "Tabs") selectTopic(-1);
        requestAnimationFrame(() => refs.focus());
        refs.insert([
          {
            key: jobs[i],
            label: jobs[i],
            text: activity.description(i),
            alias: i ? "Lakeside stays" : "Train routes",
          },
        ]);
      }}
    />
  );
  const work = (
    <button
      className="activityHeadline"
      data-cite="Activity"
      aria-expanded={sideVisible && profile.tab === "Activity" && !profile.page}
      onClick={() =>
        showWork(!sideVisible || profile.tab !== "Activity" || !!profile.page)
      }
    >
      <Atlas busy={!!running} />
      <span aria-live="polite">{activity.summary}</span>
      {sideVisible && profile.tab === "Activity" && !profile.page ? (
        <ChevronDown />
      ) : (
        <ChevronRight />
      )}
    </button>
  );
  const report = (
    <div className="report">
      <div className="bar">
        {[44, 34, 22].map((v, i) => (
          <i key={i} style={{ flex: v }} />
        ))}
      </div>
      {sources.map(([app, icon, label, time]) => (
        <div key={app} data-link="" data-cite={app}>
          <img src={icon} alt="" />
          {app}
          <span>{label}</span>
          <b className="end">{time}</b>
        </div>
      ))}
    </div>
  );
  const pack = (
    <div className="report">
      {items.map((s, i) => (
        <label key={s} data-link="" data-cite={s}>
          <input
            type="checkbox"
            checked={done[i]}
            onChange={() => tick(setAt(done, !done[i], i))}
          />
          {s}
        </label>
      ))}
    </div>
  );
  const views: Record<string, ReactNode> = {
    ...tour.panels,
    "Japan in bloom": (
      <>
        <img
          className="feature"
          src={places[picked].src}
          alt={places[picked].city}
        />
        <div className="tabs">
          {places.map((p, i) => (
            <button
              key={p.city}
              aria-pressed={picked === i}
              onClick={() => pick(i)}
            >
              {p.city}
            </button>
          ))}
        </div>
        <h3>{places[picked].dates}</h3>
        <p>{places[picked].plan}</p>
      </>
    ),
    Activity: (
      <>
        <h3>Atlas</h3>
        {jobRows}
        <p className="muted">Paused work stays here until you resume it.</p>
      </>
    ),
    Library: (
      <>
        {actions.saved.length > 0 && (
          <>
            <h3>Bookmarks</h3>
            {actions.saved.map((s) => (
              <button
                className="hit bookmarkHit"
                key={s.thread + s.cite.key}
                onClick={() => returnTo(s)}
              >
                <b>{s.cite.label}</b> {s.cite.text}
              </button>
            ))}
          </>
        )}
        {trip}
        <h3>Weekly report</h3>
        {report}
        <h3>Packing list</h3>
        {pack}
      </>
    ),
    Search: (
      <>
        <TextField
          label="Search Rinks and messages"
          type="search"
          autoFocus
          value={query}
          onChange={(e) => find(e.target.value)}
        />
        {owners.flatMap((owner, i) =>
          (i < rinks.length
            ? [
                rinks[owner],
                actions.revision(question, i)?.textContent ?? prompts[i],
                answers[i],
                ...messages[i],
              ]
            : examples[i - firstExample]
              ? [
                  examples[i - firstExample].name,
                  actions.revision(question, i)?.textContent ??
                    examples[i - firstExample].prompt,
                  ...messages[i],
                ]
              : messages[i]
          )
            .filter((t) => t.toLowerCase().includes(query.toLowerCase()))
            .map((t, j) => (
              <button key={i + "-" + j} className="hit" onClick={() => go(i)}>
                <Mark n={owner} />
                {t}
              </button>
            )),
        )}
        <p className="muted">
          {query
            ? "End of results"
            : "Select a match to open its conversation."}
        </p>
      </>
    ),
    Appearance: (
      <>
        <h3>Style</h3>
        {[...scenes, ...legacyStyles].map((s) => (
          <button
            key={s}
            className="hit"
            onClick={() => choose(styles.indexOf(s))}
          >
            {s}
            {s === styles[mode] && <Check className="end" />}
          </button>
        ))}
        <label className="sidebar-choice">
          Theme color
          <input
            type="color"
            value={tint || "#de7049"}
            onChange={(e) => setTint(e.target.value)}
          />
        </label>
        {tint && (
          <button className="hit" onClick={() => setTint("")}>
            Restore preset colors
          </button>
        )}
        <h3>Conversation</h3>
        <label className="sidebar-choice">
          Trip response
          <select
            value={rich}
            onChange={(e) => setRich(e.target.value as ResponseStyle)}
          >
            {responses.map((x) => (
              <option key={x}>{x}</option>
            ))}
          </select>
        </label>
        <label className="sidebar-choice">
          Message actions
          <select
            value={actions.mode}
            onChange={(e) =>
              actions.select(e.target.value as typeof actions.mode)
            }
          >
            {actionModes.map((x) => (
              <option key={x}>{x}</option>
            ))}
          </select>
        </label>
        <label className="sidebar-choice">
          Parallel chats
          <select
            value={arrangement}
            onChange={(e) => {
              arrange(e.target.value as Arrangement);
              setParallel(true);
              if (topic < 0) selectTopic(0);
            }}
          >
            {arrangements.map((x) => (
              <option key={x}>{x}</option>
            ))}
          </select>
        </label>
        <label className="sidebar-choice">
          Chat layout
          <select value={layout} onChange={(e) => setLayout(e.target.value)}>
            {layouts.map((v) => (
              <option key={v}>{v}</option>
            ))}
          </select>
        </label>
        <label className="sidebar-choice">
          Composer
          <select
            value={composerLayout}
            onChange={(e) =>
              changeComposer(e.target.value as typeof composerLayout)
            }
          >
            {composerLayouts.map((v) => (
              <option key={v}>{v}</option>
            ))}
          </select>
        </label>
        {composerLayout === "Contextual" && (
          <>
            <h3>Pin to composer</h3>
            {["Computer", "Library", "Approval mode", "Reasoning"].map(
              (key) => (
                <label className="sidebar-choice" key={key}>
                  {key}
                  <input
                    type="checkbox"
                    checked={pins.includes(key)}
                    onChange={(e) =>
                      pin(
                        e.target.checked
                          ? [...pins, key]
                          : pins.filter((v) => v !== key),
                      )
                    }
                  />
                </label>
              ),
            )}
          </>
        )}
        <label className="sidebar-choice">
          Rink profile
          <select
            value={profile.mode}
            onChange={(e) =>
              profile.change(e.target.value as typeof profile.mode)
            }
          >
            {profiles.map((v) => (
              <option key={v}>{v}</option>
            ))}
          </select>
        </label>
        <label className="sidebar-choice">
          Live activity
          <select
            value={activity.layout}
            onChange={(e) => {
              activity.select(e.target.value as typeof activity.layout);
              toggle(!overlay);
            }}
          >
            {activityLayouts.map((v) => (
              <option key={v}>{v}</option>
            ))}
          </select>
        </label>
        <h3>Sidebar</h3>
        <label className="sidebar-choice">
          Chat rows
          <select value={rowView} onChange={(e) => setRowView(e.target.value)}>
            {rowViews.map((label) => (
              <option key={label}>{label}</option>
            ))}
          </select>
        </label>
        <label className="sidebar-choice">
          Icons
          <select value={icons} onChange={(e) => setIcons(e.target.value)}>
            {sidebarIcons.map((label) => (
              <option key={label}>{label}</option>
            ))}
          </select>
        </label>
        <label className="sidebar-choice">
          Spacing
          <select value={spacing} onChange={(e) => setSpacing(e.target.value)}>
            {sidebarSpacing.map((label) => (
              <option key={label}>{label}</option>
            ))}
          </select>
        </label>
        <button className="hit" onClick={() => setDark(!dark)}>
          {dark ? <Sun /> : <Moon />}Switch to {dark ? "light" : "dark"}
        </button>
        <label className="hit">
          <Photo />
          Choose wallpaper
          <input
            className="sr"
            type="file"
            accept="image/jpeg,image/png,image/webp"
            onChange={(e) => {
              const f = e.target.files?.[0];
              if (f) {
                wallpaper(URL.createObjectURL(f));
                e.target.value = "";
              }
            }}
          />
        </label>
        {photo && (
          <button className="hit" onClick={() => wallpaper("")}>
            Remove wallpaper
          </button>
        )}
        <p className="muted">This preview keeps changes in this tab only.</p>
      </>
    ),
    Computer: (
      <>
        <div className="line">
          <Mark n={0} />
          Atlas · Browser
        </div>
        <div className="browser">
          <small>
            <Globe /> {job ? "Lake stays" : "Rail routes"} · Demo
          </small>
          <img src={job ? fuji : kyoto} alt="" />
          <strong>{job ? "Lake Kawaguchi" : "Kyoto → Mishima"}</strong>
          <p>{activity.description(job)}</p>
        </div>
        {(control || activity.state[job] === "running") && (
          <Button onClick={() => activity.hold(control ? null : job)}>
            {control ? "Hand back to Atlas" : "Take control"}
          </Button>
        )}
        <p className="muted">
          {control
            ? "You have browser input. Try switching the preview below."
            : "Simulated Computer. No remote device is connected."}
        </p>
        {control && (
          <Button variant="outline" onClick={() => watch(1 - job)}>
            View {job ? "train routes" : "lakeside stays"}
          </Button>
        )}
        <h3>Activity</h3>
        {jobRows}
      </>
    ),
  };
  return (
    <div className="prototype">
      <div
        className={"shell mode" + mode + (photo ? " custom" : "")}
        data-scene={mode >= legacyStyles.length ? styles[mode] : undefined}
        data-spacing={spacing}
        data-rows={rowView}
        data-ghoul={dark ? "dark" : "light"}
        data-tint={tint || undefined}
        style={
          {
            ...(photo ? { backgroundImage: 'url("' + photo + '")' } : {}),
            "--tint": tint,
          } as React.CSSProperties
        }
      >
        {navOpen && mobile && (
          <button
            aria-label="Dismiss sidebar"
            className="scrim"
            onClick={() => showNav(false)}
          />
        )}
        {navOpen && (
          <aside inert={(!!panel && overlay) || floating}>
            <div className="brand">
              {mode >= legacyStyles.length ? <Fold /> : <Mark n={3} />}
              Rinkie
              {mobile && (
                <Tool
                  name="Close navigation"
                  icon={X}
                  action={() => showNav(false)}
                />
              )}
            </div>
            <button className="nav" onClick={newChat}>
              {tools && <SquarePen />}
              New chat
            </button>
            {nav.map(([title, Icon]) => (
              <button
                key={title}
                aria-label={title}
                className="nav"
                aria-pressed={panel === title}
                onClick={() => open(title)}
              >
                {tools && <Icon />}
                {title}
                {title === "Activity" && (
                  <span className="count end">{running}</span>
                )}
                {title === "Search" && <small className="end">⌘ K</small>}
              </button>
            ))}
            <div className="section">Rinks</div>
            {conversationRow(0)}
            {thread === 0 && activity.layout === "Journal" && (
              <WorkLinks
                activity={activity}
                visible={sideVisible}
                onChoose={(i) => {
                  open("");
                  showWork(true);
                  activity.inspect(i);
                  requestAnimationFrame(() =>
                    document
                      .querySelector<HTMLButtonElement>(
                        '.workArea [data-job="' + i + '"]',
                      )
                      ?.focus(),
                  );
                }}
              />
            )}
            {sideVisible && branches && sideWork}
            {rinks.slice(1).map((_, i) => conversationRow(i + 1))}
            {owners.length > rinks.length && (
              <div className="section">Chats</div>
            )}
            {owners.map((_, i) => i >= rinks.length && conversationRow(i))}
            <div className="section">Pinned</div>
            <button
              className="nav pin"
              aria-pressed={panel === "Japan in bloom"}
              onClick={() => open("Japan in bloom")}
            >
              {icons === "All" && <MapPin />} Japan in bloom
            </button>
            <button
              className="nav pin"
              aria-pressed={!panel && fromPin}
              onClick={() => go(1, true)}
            >
              {icons === "All" && <FileText />} Weekly report
            </button>
            <button
              className="nav settings"
              aria-pressed={panel === "Appearance"}
              onClick={() => open("Appearance")}
            >
              {tools && <Settings2 />}
              Appearance
            </button>
          </aside>
        )}
        <main inert={floating || (mobile && navOpen) || (!!panel && overlay)}>
          <header>
            <Tool
              name="Sidebar"
              icon={PanelLeft}
              action={() => showNav(!navOpen)}
            />
            {tour.header ??
              (thread === 0 && activity.layout === "Journal" ? (
                <button
                  className="openProfile"
                  aria-label="Atlas profile"
                  title="Atlas profile"
                  onClick={() => showWork(!sideVisible)}
                >
                  <Mark n={rink} />
                </button>
              ) : (
                <Mark n={rink} />
              ))}
            <b className="sr">{name}</b>
            {!tour.group &&
              mode >= legacyStyles.length &&
              (!fresh || example) && (
                <span className="chatTitle truncate">
                  {example?.name ?? titles[thread]}
                </span>
              )}
            <div className="end" />
            {tour.tools}
            {fresh && !example && (
              <button className="back" onClick={() => go(rink)}>
                Main chat
              </button>
            )}
            {thread === 0 && (
              <Tool
                name={inTrip ? "Close parallel chats" : "Parallel chats"}
                icon={MessagesSquare}
                action={() =>
                  inTrip ? closeParallel() : openTopic(Math.max(topic, 0))
                }
              />
            )}
            <Tool name="Start new chat" icon={SquarePen} action={newChat} />
            <Tool
              name="Appearance"
              icon={Palette}
              action={() => open("Appearance")}
            />
            <Tool
              name="Open Computer"
              icon={Monitor}
              action={() => open("Computer")}
            />
          </header>
          {showParallel && arrangement === "Tabs" && (
            <TopicTabs {...topicProps} />
          )}
          <div
            className="chatSpace"
            data-parallel={showParallel ? arrangement : undefined}
          >
            <div
              className="chatLane"
              hidden={
                showParallel &&
                (arrangement === "Split" ||
                  (arrangement === "Tabs" && topic >= 0))
              }
            >
              <div ref={chat} className="scroll">
                {fresh && !example && !origin && !messages[thread].length ? (
                  <div className="welcome">
                    <Halftone />
                    <Mark n={rink} />
                    <h1>What’s on your mind?</h1>
                  </div>
                ) : (
                  <div
                    className="thread"
                    data-group={tour.group}
                    data-layout={layout}
                  >
                    {origin && (
                      <div className="sideOrigin">
                        <button onClick={() => returnTo(origin)}>
                          ← Back to source
                        </button>
                        <p>{origin.cite.text}</p>
                      </div>
                    )}
                    {(!fresh || example) && (
                      <>
                        <div className="messageTurn">
                          {layout === "Journal" && (
                            <div className="author you">
                              You <small>9:41 AM</small>
                              {actions.bar(question)}
                            </div>
                          )}
                          {actions.editor(question) ?? (
                            <div
                              className="bubble"
                              data-link={promptRevision ? undefined : ""}
                              data-cite="Question"
                              data-label="You"
                            >
                              {promptRevision
                                ? refs.message(
                                    -1,
                                    promptRevision,
                                    tour.formatMentions,
                                  )
                                : tour.group
                                  ? tour.groupPrompt
                                  : (example?.prompt ?? prompts[rink])}
                            </div>
                          )}
                        </div>
                        <div className="messageTurn">
                          <div className="author">
                            {tour.group ? null : example?.busy ? (
                              <>
                                <Atlas busy />
                                <span className="muted" role="status">
                                  Checking the fare
                                </span>
                              </>
                            ) : (
                              <Mark n={rink} />
                            )}
                            <span className="sr">{name}</span>
                            {actions.bar({ key: "Answer" })}
                          </div>
                          {example ? (
                            example.body
                          ) : rink === 0 ? (
                            <div className="exchange">
                              <div className="reply">
                                {rich !== "Original" ? (
                                  <RichReply
                                    style={rich}
                                    places={places}
                                    evidence={
                                      layout === "Split" ? null : evidence
                                    }
                                  />
                                ) : (
                                  <>
                                    {layout === "Journal" && evidence}
                                    <p
                                      data-link=""
                                      data-cite="Answer"
                                      data-label={name}
                                    >
                                      {answers[rink]}
                                    </p>
                                    {layout === "Inline" && evidence}
                                    {trip}
                                  </>
                                )}
                                {work}
                              </div>
                              {layout === "Split" && (
                                <div className="inspector">
                                  <h3>Sources</h3>
                                  {evidence}
                                </div>
                              )}
                            </div>
                          ) : (
                            <>
                              <p
                                data-link=""
                                data-cite="Answer"
                                data-label={name}
                              >
                                {answers[rink]}
                              </p>
                              {rink === 1 ? report : pack}
                            </>
                          )}
                        </div>
                      </>
                    )}
                    {messages[thread].map((line, i) => {
                      const item = { key: "Message " + (i + 1), index: i };
                      return (
                        <div key={i} className="messageTurn">
                          {layout === "Journal" && (
                            <div className="author">You{actions.bar(item)}</div>
                          )}

                          {actions.editor(item) ??
                            (line && (
                              <div
                                className="bubble sent"
                                data-cite={"Message " + (i + 1)}
                                data-label="You"
                              >
                                {refs.message(
                                  i,
                                  actions.revision(item),
                                  tour.formatMentions,
                                )}
                              </div>
                            ))}
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  send();
                }}
              >
                <ComposerControls
                  pins={pins}
                  layout={composerLayout}
                  thread={thread}
                  values={{
                    device: deviceFor(thread),
                    model: modelFor(thread),
                    approval: choices[thread]?.approval ?? "Auto",
                    reasoning: choices[thread]?.reasoning ?? "Medium",
                  }}
                  configure={configure}
                  focus={refs.focus}
                  library={() => open("Library")}
                  pick={
                    !fresh || example || origin || messages[thread].length > 0
                      ? refs.pick
                      : undefined
                  }
                  attach={refs.attach}
                  ready={!!refs.text(thread).trim()}
                  hasSources={refs.hasSources}
                >
                  {refs.composer}
                  <div ref={input} className="editorMount" />
                </ComposerControls>
              </form>
            </div>
            {jobs.map((key, index) => (
              <ParallelPane
                key={key}
                index={index}
                {...topicProps}
                visible={
                  showParallel && (arrangement === "Split" || index === topic)
                }
                activity={activity}
                quote={quoteTopic}
              />
            ))}
          </div>
        </main>
        {sideVisible && !branches && (
          <>
            {floating && (
              <button
                className="shade"
                aria-label="Dismiss work"
                onClick={() => showWork(false)}
              />
            )}
            {activity.layout === "Journal" ? (
              <RinkProfile
                profile={profile}
                close={() => showWork(false)}
                open={open}
                device={deviceFor(thread)}
                model={modelFor(thread)}
                approval={choices[thread]?.approval ?? "Auto"}
                compact={overlay}
              >
                {sideWork}
              </RinkProfile>
            ) : (
              <section className="workArea" aria-label="Background work">
                {sideWork}
              </section>
            )}
          </>
        )}
        {!panel && refs.overlay}
        {!panel && actions.overlay}
        {panel && (
          <>
            <button
              className="shade"
              aria-label="Dismiss panel"
              onClick={() => open("")}
            />
            <section className="panel" aria-label={panel}>
              <header>
                <b>{panel}</b>
                <span className="end" />
                <IconButton
                  ref={close}
                  label="Close panel"
                  variant="quiet"
                  onClick={() => open("")}
                >
                  <X />
                </IconButton>
              </header>
              <div className="body">{views[panel]}</div>
            </section>
          </>
        )}
      </div>
    </div>
  );
}
createRoot(document.getElementById("root")!).render(<App />);
