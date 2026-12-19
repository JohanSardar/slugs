import { useState, useEffect, useRef, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { Button, IconButton, Switch, TextField } from "@ghoul/ui";
import {
  Monitor,
  Activity,
  Library,
  Users,
  CalendarClock,
  Plug,
  Search,
  Bell,
  Settings2,
  Sparkles,
  PanelsTopLeft,
  Smartphone,
  Component,
  ChevronRight,
  PanelLeft,
  Moon,
  Sun,
  Pause,
  Play,
  FileText,
  ArrowUp,
  Pin,
  Plus,
  X,
  ArrowUpRight,
  ArrowLeft,
  Check,
  Columns2,
  Mic,
  MousePointer2,
  Terminal,
  Globe,
  Clock3,
  Folder,
  Maximize2,
  Minimize2,
  Command,
  History,
  BookOpen,
  Mail,
  Plane,
  Lock,
  Menu,
  ChevronDown,
} from "lucide-react";
import "@ghoul/ui/style.css";
import "./style.css";
import { Fold } from "./scenes";
import { Mark } from "./mark";
import kyoto from "./images/kyoto.webp";
import fuji from "./images/fuji.webp";
import tokyo from "./images/tokyo.webp";
import lake from "./images/lake.webp";
import night from "./images/night.webp";
import gmail from "./images/gmail.webp";
import calendar from "./images/calendar.webp";
import github from "./images/github.svg";
import linear from "./images/linear.svg";
import notion from "./images/notion.svg";
import "./workspace.css";

const pages = [
  "Computers",
  "Activity",
  "Library",
  "Rinks",
  "Routines",
  "Connections",
  "Search",
  "Notifications",
  "Settings",
  "Onboarding",
  "Desktop",
  "Mobile",
  "Ghoul",
] as const;
type Page = (typeof pages)[number];
const icons = [
  Monitor,
  Activity,
  Library,
  Users,
  CalendarClock,
  Plug,
  Search,
  Bell,
  Settings2,
  Sparkles,
  PanelsTopLeft,
  Smartphone,
  Component,
];
const groups = ["Workspace", "Manage", "Personal", "Experiences"];
const catalog = [
  {
    title: "Kyoto at dusk",
    image: kyoto,
    body: "Walk the stone lanes of Higashiyama before sunset. Meet Emi at seven for dinner.",
  },
  {
    title: "Lake Kawaguchi",
    image: fuji,
    body: "Take the 9:33 train to Mishima. The inn can pick us up at three.",
  },
  {
    title: "Tokyo on foot",
    image: tokyo,
    body: "Follow the Meguro River at dusk, then walk up the hill to Daikanyama.",
  },
];
const apps = [
  ["Gmail", gmail, "Read mail and prepare drafts"],
  ["Calendar", calendar, "Read availability and create events"],
  ["GitHub", github, "Read repositories and pull requests"],
  ["Linear", linear, "Read and update issues"],
  ["Notion", notion, "Read selected pages"],
];
const baseRinks = ["Atlas", "Nova", "Echo"];
const about = [
  "Plan trips around slow mornings and short transfers. Ask before booking.",
  "Research the details and link every source.",
  "Keep an eye on my inbox and draft replies in my voice.",
];
const themes = ["Apricot", "Graphite", "Alpine"];
const start =
  pages.find((p) => p === decodeURIComponent(location.hash.slice(1))) ??
  "Computers";
function Line({
  icon,
  title,
  detail,
  end,
  act,
}: {
  icon?: ReactNode;
  title: string;
  detail?: string;
  end?: ReactNode;
  act?: () => void;
}) {
  const content = (
    <>
      {icon}
      <span className="ws-text">
        <strong>{title}</strong>
        {detail && <small>{detail}</small>}
      </span>
      {end ?? (act ? <ChevronRight /> : null)}
    </>
  );
  return act ? (
    <button className="ws-line" onClick={act}>
      {content}
    </button>
  ) : (
    <div className="ws-line">{content}</div>
  );
}
function Tabs({
  items,
  value,
  onChange,
}: {
  items: string[];
  value: number;
  onChange: (i: number) => void;
}) {
  return (
    <div className="ws-tabs">
      {items.map((x, i) => (
        <button
          key={x + i}
          aria-pressed={i === value}
          onClick={() => onChange(i)}
        >
          {x}
        </button>
      ))}
    </div>
  );
}
function Select({
  label,
  value,
  items,
  set,
}: {
  label: string;
  value: string;
  items: string[];
  set: (v: string) => void;
}) {
  return (
    <label className="ws-select">
      {label}
      <select value={value} onChange={(e) => set(e.target.value)}>
        {items.map((x) => (
          <option key={x}>{x}</option>
        ))}
      </select>
    </label>
  );
}
function Workspace() {
  const [page, setPage] = useState<Page>(start),
    [rail, openRail] = useState(innerWidth > 890),
    [theme, palette] = useState("Apricot"),
    [dark, nightMode] = useState(false);
  const [drawer, detail] = useState(""),
    [query, find] = useState(""),
    [filter, scope] = useState(0),
    [focus, highlight] = useState(0);
  const [machine, selectMachine] = useState(0),
    [screen, view] = useState(0),
    [states, change] = useState(["Running", "Running"]),
    [place, browse] = useState(1),
    [large, enlarge] = useState(false);
  const [field, setField] = useState("");
  const [logs, log] = useState([
    "Atlas opened the inn’s website",
    "Nova started the train comparison",
  ]);
  const [files, store] = useState(catalog.map((f) => [f.body])),
    [file, chooseFile] = useState(0),
    [draft, edit] = useState(""),
    [version, read] = useState(0),
    [pins, pin] = useState([0]),
    [library, layout] = useState(0),
    [shared, share] = useState<number[]>([]);
  const [editingRink, selectEditor] = useState(0),
    [allow, permit] = useState(false);
  const [rinks, rename] = useState(baseRinks),
    [instructions, write] = useState(about),
    [rink, choose] = useState(0),
    [identity, name] = useState(""),
    [mind, describe] = useState(""),
    [mode, configure] = useState(0),
    [memory, remember] = useState([true, false, false]);
  const [rules, routines] = useState([
    {
      title: "Watch return fare",
      when: "Every morning",
      body: "Compare Haneda to Chicago fares. Tell me if the price drops.",
      enabled: true,
    },
    {
      title: "Station pickup",
      when: "When mail arrives",
      body: "Check for pickup instructions from the inn.",
      enabled: true,
    },
    {
      title: "Weekly travel notes",
      when: "Every Friday",
      body: "Collect the week’s updates in my travel journal.",
      enabled: false,
    },
  ]);
  const [rule, selectRule] = useState(0),
    [form, revise] = useState(rules[0]);
  const [accounts, connect] = useState(
      apps.map(([title, , permission], i) => ({
        title,
        permission,
        account: i >= 2 ? "Studio" : "Personal",
        access: i === 4 ? [] : [i === 2 ? 1 : 0],
      })),
    ),
    [account, selectAccount] = useState(0),
    [url, endpoint] = useState("");
  const [decision, decide] = useState(""),
    [seen, markRead] = useState(false),
    [alerts, notify] = useState(true),
    [settings, section] = useState(0),
    [model, provide] = useState("Existing subscription"),
    [instance, host] = useState("This computer"),
    [address, link] = useState(""),
    [stage, step] = useState(0),
    [first, create] = useState("");
  const [tab, switchTab] = useState(0),
    [split, divide] = useState(true),
    [tray, pop] = useState(false),
    [drafts, setDrafts] = useState<Record<number, string>>({}),
    [threads, setThreads] = useState<Record<number, string[]>>({}),
    [voice, speak] = useState(false),
    [widget, widgetMode] = useState(false),
    [sample, example] = useState(0);
  const content = useRef<HTMLDivElement>(null),
    dialog = useRef<HTMLDialogElement>(null);
  const update = <T,>(arr: T[], i: number, v: T) =>
    arr.map((x, j) => (j === i ? v : x));
  function go(p: Page) {
    setPage(p);
    detail("");
    pop(false);
    enlarge(false);
    find("");
    scope(0);
    highlight(0);
    if (innerWidth <= 890) openRail(false);
    content.current?.scrollTo(0, 0);
  }
  useEffect(() => {
    function shortcuts(e: KeyboardEvent) {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        go("Search");
      }
      if (e.key === "Escape") {
        pop(false);
        enlarge(false);
        if (innerWidth <= 890) openRail(false);
      }
    }
    function switchView(e: MessageEvent) {
      if (e.source === parent && pages.some((x) => x === e.data)) go(e.data);
    }
    const mq = matchMedia("(max-width:890px)"),
      resize = () => openRail(!mq.matches);
    mq.addEventListener("change", resize);
    window.addEventListener("keydown", shortcuts);
    window.addEventListener("message", switchView);
    return () => {
      mq.removeEventListener("change", resize);
      window.removeEventListener("keydown", shortcuts);
      window.removeEventListener("message", switchView);
    };
  }, []);
  useEffect(() => {
    if (drawer) dialog.current?.showModal();
    else dialog.current?.close();
  }, [drawer]);
  const record = (title: string) => log((prev) => [title, ...prev]);
  const active = states[machine],
    names = [rinks[0] + " · Cloud Computer", rinks[1] + " · MacBook Pro"];
  function control(i: number, v: string) {
    change(update(states, i, v));
    record(names[i] + " · " + v);
  }
  function machinePage(i: number) {
    selectMachine(i);
    go("Computers");
  }
  function documentPage(i: number) {
    chooseFile(i);
    edit(files[i].at(-1)!);
    read(files[i].length - 1);
    detail("Document");
  }
  function editRink(i: number) {
    selectEditor(i);
    permit(memory[i] ?? false);
    name(rinks[i] ?? "");
    describe(instructions[i] ?? "");
    detail(i === rinks.length ? "Create Rink" : "Edit Rink");
  }
  function routine(i: number) {
    selectRule(i);
    revise(
      rules[i] ?? { title: "", when: "Every morning", body: "", enabled: true },
    );
    detail("Routine");
  }
  function accountPage(i: number) {
    selectAccount(i);
    detail("Account access");
  }
  const renderLogo = (i: number) =>
    apps[i] ? (
      <img className={i >= 2 ? "ws-mono" : ""} src={apps[i][1]} alt="" />
    ) : (
      <Plug />
    );
  const subtitle = [
    "Checking available lake rooms",
    "Comparing train connections",
  ];
  const pending = decision
    ? "Dinner invitation · " + decision
    : "Dinner with Emi";
  const onboard = () => {
    const n = first.trim() || "New Rink";
    rename([...rinks, n]);
    write([...instructions, ""]);
    remember([...memory, false]);
    choose(rinks.length);
    step(0);
    create("");
    go("Desktop");
    switchTab(0);
  };
  const resultList = [
    ...catalog.map((d, i) => ({
      title: d.title,
      description: "Library · " + files[i].at(-1),
      act: () => documentPage(i),
      icon: <img src={d.image} alt="" />,
    })),
    ...rinks.map((n, i) => ({
      title: n,
      description: "Rink · " + instructions[i],
      act: () => editRink(i),
      icon: <Mark n={i % 3} />,
    })),
    ...rules.map((r, i) => ({
      title: r.title,
      description: r.when,
      act: () => routine(i),
      icon: <CalendarClock />,
    })),
    ...pages
      .filter((p) => p !== "Search")
      .map((p) => ({
        title: p,
        description: "Open " + p,
        act: () => go(p),
        icon: <ArrowUpRight />,
      })),
  ];
  const results = resultList.filter((r) =>
    (r.title + " " + r.description).toLowerCase().includes(query.toLowerCase()),
  );
  const chat = drafts[rink] ?? "";
  const messages = threads[rink] ?? [];
  const say = (value: string) => setDrafts({ ...drafts, [rink]: value });
  function submit() {
    if (chat.trim()) {
      setThreads({ ...threads, [rink]: [...messages, chat] });
      say("");
    }
  }
  const composer = (
    <div className="ws-compose">
      <input
        aria-label="Message Rink"
        value={chat}
        onChange={(e) => say(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Enter" && !e.nativeEvent.isComposing) submit();
        }}
        placeholder={"Message " + rinks[rink] + "…"}
      />
      <IconButton
        label="Voice preview"
        variant="quiet"
        onClick={() => speak(!voice)}
      >
        <Mic />
      </IconButton>
      <IconButton label="Send message" disabled={!chat.trim()} onClick={submit}>
        <ArrowUp />
      </IconButton>
    </div>
  );
  const chatView = (
    <div className="ws-chat">
      <div className="ws-flex">
        <Mark n={rink % 3} />
        <select
          aria-label="Chat with"
          value={rink}
          onChange={(e) => {
            choose(Number(e.target.value));
            speak(false);
          }}
        >
          {rinks.map((n, i) => (
            <option key={i} value={i}>
              {n}
            </option>
          ))}
        </select>
      </div>
      <p>
        {rink === 0
          ? "The inn can hold your room until Friday. I’ve added the evening walk to your Kyoto journal."
          : "What would you like to work on?"}
      </p>
      {rink === 0 && (
        <button className="ws-hero" onClick={() => documentPage(0)}>
          <img src={catalog[0].image} alt="" />
          <span>{catalog[0].title}</span>
        </button>
      )}
      {messages.map((m, i) => (
        <p key={i} className="ws-sent">
          {m}
        </p>
      ))}
      {voice && (
        <button
          className="ws-link"
          onClick={() => {
            say(chat + " Check the return fare.");
            speak(false);
          }}
        >
          Insert sample dictation
        </button>
      )}
      {composer}
    </div>
  );
  const feed = (
    <>
      <Line
        icon={<img src={calendar} alt="" />}
        title={pending}
        detail="April 3 · 7 PM in Kyoto"
        act={() => detail("Dinner with Emi")}
      />
      <Line
        icon={<Mark n={0} />}
        title="Kyoto journal updated"
        detail={rinks[0] + " · Version " + files[0].length}
        act={() => documentPage(0)}
      />
      <Line
        icon={<Plane />}
        title="Haneda to Chicago"
        detail="Return fare unchanged · $814"
        act={() => routine(0)}
      />
    </>
  );
  const runRows = states.map((s, i) => (
    <Line
      key={i}
      title={i ? "Kyoto to Mishima" : "Lakeside stays"}
      detail={names[i] + " · " + (s === "Running" ? subtitle[i] : s)}
      icon={<Mark n={i} />}
      end={
        <div className="ws-flex">
          <IconButton
            variant="quiet"
            label={(s === "Running" ? "Pause " : "Resume ") + rinks[i]}
            onClick={() => control(i, s === "Running" ? "Paused" : "Running")}
          >
            {s === "Running" ? <Pause /> : <Play />}
          </IconButton>
          <IconButton
            variant="quiet"
            label={"Inspect " + rinks[i]}
            onClick={() => machinePage(i)}
          >
            <ChevronRight />
          </IconButton>
        </div>
      }
    />
  ));
  const browser = (
    <div className="ws-window">
      <div className="ws-flex ws-url">
        <Globe />
        {machine ? "rail.example / timetables" : "kawaguchi.example / stays"}
      </div>
      {machine ? (
        <div className="ws-rail">
          <h2>Kyoto → Mishima</h2>
          {["09:33 — 11:37", "10:08 — 12:02", "11:33 — 13:37"].map((x, i) => (
            <Line
              key={x}
              icon={<Clock3 />}
              title={x}
              detail={i === 0 ? "Direct · preferred" : "Direct"}
              act={() => {
                if (active === "You have control")
                  record("Selected departure " + x);
                detail("Train times");
              }}
            />
          ))}
        </div>
      ) : (
        <>
          <div className="ws-hero">
            <img src={[lake, fuji, night][place]} alt="" />
            <span>
              {["Forest hideaway", "The north shore", "After dark"][place]}
            </span>
          </div>
          <div className="ws-listing">
            <div>
              <strong>
                {["Garden suite", "Fuji view suite", "Private cabin"][place]}
              </strong>
              <small>April 4–6 · Two guests</small>
            </div>
            <strong>{["$155", "$185", "$210"][place]} / night</strong>
          </div>
        </>
      )}
    </div>
  );
  const title = (t: string, action?: ReactNode) => (
    <div className="ws-heading">
      <h1>{t}</h1>
      {action}
    </div>
  );
  const add = (label: string, fn: () => void) => (
    <Button size="small" onClick={fn}>
      <Plus />
      {label}
    </Button>
  );
  const machineView = (
    <>
      {title(
        "Computers",
        <IconButton
          label={large ? "Restore view" : "Expand view"}
          variant="quiet"
          onClick={() => enlarge(!large)}
        >
          {large ? <Minimize2 /> : <Maximize2 />}
        </IconButton>,
      )}
      <Tabs items={names} value={machine} onChange={selectMachine} />
      <div className="ws-spread">
        <span className="ws-flex">
          <Mark n={machine} />
          {active === "Running" ? subtitle[machine] : active}
        </span>
        <Button
          size="small"
          onClick={() =>
            control(
              machine,
              active === "You have control" ? "Running" : "You have control",
            )
          }
        >
          {active === "You have control" ? "Hand back" : "Take over"}
        </Button>
      </div>
      {screen === 0 ? (
        browser
      ) : screen === 1 ? (
        <pre className="ws-terminal">{logs.join("\n")}</pre>
      ) : (
        <div className="ws-window">
          {catalog.map((f, i) => (
            <Line
              key={i}
              title={f.title + ".md"}
              icon={<FileText />}
              act={() => documentPage(i)}
            />
          ))}
        </div>
      )}
      <div className="ws-spread">
        <Tabs
          items={["Browser", "Terminal log", "Files"]}
          value={screen}
          onChange={view}
        />
        {active === "You have control" && !machine && !screen && (
          <button className="ws-link" onClick={() => browse((place + 1) % 3)}>
            Next room →
          </button>
        )}
      </div>
    </>
  );
  const activityView = (
    <>
      {title("Activity")}
      <Tabs
        items={["Overview", "Needs you", "History"]}
        value={filter}
        onChange={scope}
      />
      {filter === 0 && (
        <>
          <h3>In progress</h3>
          {runRows}
        </>
      )}
      {filter !== 2 && (
        <>
          <h3>Needs you</h3>
          {decision ? (
            <p>All caught up.</p>
          ) : (
            <Line
              icon={<img src={calendar} alt="" />}
              title={pending}
              detail="Review the invitation before it goes out"
              act={() => detail("Dinner with Emi")}
            />
          )}
        </>
      )}
      {filter !== 1 && (
        <>
          <h3>Recent activity</h3>
          {logs.map((l, i) => (
            <Line key={i} title={l} icon={<History />} />
          ))}
        </>
      )}
    </>
  );
  const libraryView = (
    <>
      {title(
        "Library",
        <Tabs items={["Gallery", "List"]} value={library} onChange={layout} />,
      )}
      <h3>Japan in bloom</h3>
      <div className={library ? "" : "ws-gallery"}>
        {catalog.map((f, i) =>
          library ? (
            <Line
              key={i}
              title={f.title}
              detail={"Version " + files[i].length}
              icon={<img src={f.image} alt="" />}
              act={() => documentPage(i)}
            />
          ) : (
            <button key={i} className="ws-file" onClick={() => documentPage(i)}>
              <img src={f.image} alt="" />
              <strong>{f.title}</strong>
              <small>
                {rinks[0]} · Version {files[i].length}
              </small>
            </button>
          ),
        )}
      </div>
      <h3>Pinned</h3>
      {pins.length ? (
        pins.map((i) => (
          <Line
            key={i}
            title={catalog[i].title}
            detail="Travel journal"
            icon={<Pin />}
            act={() => documentPage(i)}
          />
        ))
      ) : (
        <p>Pin a document from its preview.</p>
      )}
      <h3>Shared</h3>
      {shared.length ? (
        shared.map((i) => (
          <Line
            key={i}
            title={catalog[i].title}
            detail="Maya · Read only"
            act={() => documentPage(i)}
          />
        ))
      ) : (
        <p>Shared documents will appear here.</p>
      )}
    </>
  );
  const rinkView = (
    <>
      {title(
        "Rinks",
        add("New Rink", () => editRink(rinks.length)),
      )}
      <Tabs
        items={["Profiles", "Memory", "Tools"]}
        value={mode}
        onChange={configure}
      />
      {rinks.map((r, i) => (
        <Line
          key={i}
          title={r}
          icon={<Mark n={i % 3} />}
          detail={
            mode === 0
              ? instructions[i] || "No instructions yet"
              : mode === 1
                ? memory[i]
                  ? "Personal memory enabled"
                  : "Memory off"
                : accounts
                    .filter((a) => a.access.includes(i))
                    .map((a) => a.title)
                    .join(", ") || "No connected tools"
          }
          act={() => (mode === 2 ? go("Connections") : editRink(i))}
        />
      ))}
      <h3>Templates</h3>
      <Line
        icon={<BookOpen />}
        title="Travel researcher"
        detail={"Start with a copy of " + rinks[0] + "’s instructions"}
        act={() => {
          editRink(rinks.length);
          describe(instructions[0]);
        }}
      />
    </>
  );
  const routineView = (
    <>
      {title(
        "Routines",
        add("New routine", () => routine(rules.length)),
      )}
      <p>Scheduled work and events</p>
      {rules.map((r, i) => (
        <div key={i} className="ws-event">
          <Line
            title={r.title}
            detail={r.when + " · " + (r.enabled ? "Enabled" : "Paused")}
            icon={<CalendarClock />}
            act={() => routine(i)}
          />
          <Switch
            label={r.title}
            checked={r.enabled}
            onChange={() =>
              routines(update(rules, i, { ...r, enabled: !r.enabled }))
            }
          />
        </div>
      ))}
      <h3>Run history</h3>
      {logs
        .filter((l) => l.startsWith("Ran "))
        .map((l, i) => (
          <Line key={i} title={l} icon={<Check />} />
        ))}
      <Line
        title="Return fare unchanged"
        detail="Today at 8 AM · $814"
        icon={<Plane />}
      />
    </>
  );
  const connectionView = (
    <>
      {title(
        "Connections",
        add("MCP server", () => detail("Add MCP server")),
      )}
      <p>Choose an account to review access for each Rink.</p>
      {accounts.map((a, i) => (
        <Line
          key={i}
          icon={renderLogo(i)}
          title={a.title}
          detail={
            a.account +
            " · " +
            (a.access.map((j) => rinks[j]).join(", ") || "No access")
          }
          act={() => accountPage(i)}
        />
      ))}
    </>
  );
  const searchView = (
    <>
      {title("Search")}
      <div className="ws-command">
        <Search />
        <input
          autoFocus
          type="search"
          aria-label="Search workspace"
          placeholder="Find a file, Rink, routine or screen…"
          value={query}
          onChange={(e) => {
            find(e.target.value);
            highlight(0);
          }}
          onKeyDown={(e) => {
            if (!results.length) return;
            if (e.key === "Enter" && !e.nativeEvent.isComposing) {
              e.preventDefault();
              results[focus]?.act();
            }
            if (e.key === "ArrowDown" || e.key === "ArrowUp") {
              e.preventDefault();
              const next =
                (focus + (e.key === "ArrowDown" ? 1 : -1) + results.length) %
                results.length;
              highlight(next);
              content.current
                ?.querySelectorAll(".ws-line")
                [next]?.scrollIntoView({ block: "nearest" });
            }
          }}
        />
        <kbd>⌘ K</kbd>
      </div>
      <h3>{query ? "Matches" : "Browse workspace"}</h3>
      {results.map((r, i) => (
        <div key={i} className={focus === i ? "ws-current" : ""}>
          <Line
            title={r.title}
            detail={r.description}
            icon={r.icon}
            act={r.act}
          />
        </div>
      ))}
      {!results.length && <p>No matches for “{query}”.</p>}
    </>
  );
  const notices = (
    <>
      {title(
        "Notifications",
        <button className="ws-link" onClick={() => markRead(!seen)}>
          {seen ? "Mark unread" : "Mark all read"}
        </button>,
      )}
      <h3>{seen ? "Earlier" : "New today"}</h3>
      {feed}
      <h3>Delivery</h3>
      <Switch
        label="Desktop alerts"
        checked={alerts}
        onChange={() => notify(!alerts)}
      />
    </>
  );
  const modelPicker = (
    <Select
      label="Model provider"
      value={model}
      items={["Existing subscription", "API provider", "Local model"]}
      set={provide}
    />
  );
  const settingsView = (
    <>
      {title("Settings")}
      <Tabs
        items={["Personal", "Workspace", "System"]}
        value={settings}
        onChange={section}
      />
      {settings === 0 ? (
        <>
          <h3>Appearance</h3>
          <div className="ws-themes">
            {themes.map((t, i) => (
              <button
                key={t}
                aria-pressed={theme === t}
                onClick={() => {
                  palette(t);
                  nightMode(i === 1);
                }}
              >
                <span className={"ws-swatch sw" + i}>
                  <Fold />
                </span>
                {t}
                {theme === t && <Check />}
              </button>
            ))}
          </div>
          <Line
            title="Dark mode"
            end={
              <Switch
                label="Dark mode"
                checked={dark}
                onChange={() => nightMode(!dark)}
              />
            }
          />
          <Line
            title="Desktop alerts"
            end={
              <Switch
                label="Desktop alerts"
                checked={alerts}
                onChange={() => notify(!alerts)}
              />
            }
          />
          <Line
            title="Command bar"
            icon={<Command />}
            detail="⌘ K or Ctrl K"
            act={() => go("Search")}
          />
        </>
      ) : settings === 1 ? (
        <>
          {modelPicker}
          <Line
            title="Accounts and permissions"
            icon={<Lock />}
            act={() => go("Connections")}
          />
          <Line
            title="Rink access"
            detail={rinks.length + " Rinks"}
            act={() => go("Rinks")}
          />
        </>
      ) : (
        <>
          <Line
            title={instance}
            detail={instance === "This computer" ? "Local instance" : address}
            icon={<Monitor />}
            act={() => go("Onboarding")}
          />
          <Line
            title="Machines"
            detail="Cloud Computer and MacBook Pro"
            act={() => go("Computers")}
          />
        </>
      )}
    </>
  );
  const setup = (
    <div className="ws-setup">
      <Fold />
      <small>Step {stage + 1} of 3</small>
      <h1>
        {["Where will Rinkie run?", "Choose a model", "Meet your Rink"][stage]}
      </h1>
      {stage === 0 ? (
        <>
          <p>Start here or connect to an Instance you already run.</p>
          {["This computer", "Existing Instance"].map((v, i) => (
            <Line
              key={v}
              icon={i ? <Globe /> : <Monitor />}
              title={v}
              detail={
                i
                  ? "Use your server over a private network"
                  : "Keep the workspace on this device"
              }
              act={() => host(v)}
              end={instance === v ? <Check /> : <ChevronRight />}
            />
          ))}
          {instance !== "This computer" && (
            <TextField
              label="Instance URL"
              type="url"
              value={address}
              onChange={(e) => link(e.target.value)}
            />
          )}
        </>
      ) : stage === 1 ? (
        <>
          {modelPicker}
          <p>Preview only. No credentials are needed.</p>
        </>
      ) : (
        <>
          <TextField
            label="Rink name (optional)"
            value={first}
            placeholder="New Rink"
            onChange={(e) => create(e.target.value)}
          />
          <p>
            {model} · {instance}
          </p>
        </>
      )}
      <div className="ws-spread">
        {stage > 0 && <button onClick={() => step(stage - 1)}>Back</button>}
        <Button
          disabled={!stage && instance !== "This computer" && !address.trim()}
          onClick={() => (stage === 2 ? onboard() : step(stage + 1))}
        >
          {stage === 2 ? "Open conversation" : "Continue"}
        </Button>
      </div>
    </div>
  );
  const desktop = (
    <>
      <div className="ws-spread">
        <Tabs
          value={tab}
          items={[rinks[rink], "Library", "Activity"]}
          onChange={switchTab}
        />
        <div className="ws-flex">
          <IconButton
            label="Split window"
            variant="quiet"
            aria-pressed={split}
            onClick={() => divide(!split)}
          >
            <Columns2 />
          </IconButton>
          <IconButton
            label="Menu bar"
            variant="quiet"
            onClick={() => pop(!tray)}
          >
            <Fold />
          </IconButton>
        </div>
      </div>
      {tray && (
        <div className="ws-tray">
          <Line
            title="Quick message"
            icon={<ArrowUp />}
            act={() => {
              switchTab(0);
              pop(false);
              requestAnimationFrame(() =>
                content.current
                  ?.querySelector<HTMLInputElement>(".ws-compose input")
                  ?.focus(),
              );
            }}
          />
          <Line
            title="Open command bar"
            detail="⌘ K"
            icon={<Search />}
            act={() => go("Search")}
          />
        </div>
      )}
      <div className={split ? "ws-columns" : ""}>
        {tab === 0 ? chatView : tab === 1 ? libraryView : activityView}
        {split && (
          <div className="ws-side">
            <h3>Computer · {active}</h3>
            {browser}
            <button className="ws-link" onClick={() => go("Computers")}>
              Open Computer <ArrowUpRight />
            </button>
          </div>
        )}
      </div>
    </>
  );
  const mobile = (
    <div className="ws-phone">
      <div className="ws-spread">
        <strong>9:41</strong>
        <button className="ws-link" onClick={() => widgetMode(!widget)}>
          {widget ? "Open app" : "Widgets"}
        </button>
      </div>
      {widget ? (
        <div className="ws-widget">
          <h2>Good morning</h2>
          <button
            onClick={() => {
              widgetMode(false);
              scope(1);
            }}
          >
            <Mark n={0} /> {pending}
          </button>
          <button
            onClick={() => {
              widgetMode(false);
              scope(2);
            }}
          >
            <Monitor /> {states[0]} · {rinks[0]}
          </button>
        </div>
      ) : (
        <div className="ws-mobilebody">
          {filter === 0
            ? chatView
            : filter === 1
              ? feed
              : filter === 2
                ? runRows
                : libraryView}
        </div>
      )}
      <Tabs
        items={["Chat", "Inbox", "Activity", "Files"]}
        value={filter}
        onChange={(i) => {
          scope(i);
          widgetMode(false);
        }}
      />
    </div>
  );
  const controls = (
    <>
      {title("Ghoul")}
      <p>Shared controls, rendered in the active theme.</p>
      <h3>Inputs</h3>
      <TextField
        label="Document name"
        value={field}
        onChange={(e) => setField(e.target.value)}
        placeholder="Kyoto at dusk"
      />
      <Line
        title="Send alerts"
        end={
          <Switch
            label="Send alerts"
            checked={alerts}
            onChange={() => notify(!alerts)}
          />
        }
      />
      <h3>States</h3>
      <Tabs
        items={["Ready", "Loading", "Empty", "Error"]}
        value={sample}
        onChange={example}
      />
      {
        [
          <Line
            icon={<FileText />}
            title={field || "Kyoto at dusk"}
            detail="Available offline"
            act={() => detail("Example dialog")}
          />,
          <p role="status">Loading documents…</p>,
          <p>No documents in this folder.</p>,
          <p role="alert">
            This device is offline.{" "}
            <button className="ws-link" onClick={() => example(0)}>
              Retry
            </button>
          </p>,
        ][sample]
      }
      <h3>Dialog</h3>
      <Button onClick={() => detail("Example dialog")}>Open example</Button>
    </>
  );
  const views: Record<Page, ReactNode> = {
    Computers: machineView,
    Activity: activityView,
    Library: libraryView,
    Rinks: rinkView,
    Routines: routineView,
    Connections: connectionView,
    Search: searchView,
    Notifications: notices,
    Settings: settingsView,
    Onboarding: setup,
    Desktop: desktop,
    Mobile: mobile,
    Ghoul: controls,
  };
  const panel: Record<string, ReactNode> = {
    Document: (
      <>
        <img className="ws-banner" src={catalog[file].image} alt="" />
        <div className="ws-spread">
          <h2>{catalog[file].title}</h2>
          <IconButton
            label="Pin document"
            aria-pressed={pins.includes(file)}
            onClick={() =>
              pin(
                pins.includes(file)
                  ? pins.filter((x) => x !== file)
                  : [...pins, file],
              )
            }
            variant="quiet"
          >
            <Pin />
          </IconButton>
        </div>
        <Select
          label="History"
          value={"Version " + (version + 1)}
          items={files[file].map((_, i) => "Version " + (i + 1))}
          set={(v) => {
            const i = Number(v.slice(8)) - 1;
            read(i);
            edit(files[file][i]);
          }}
        />
        <textarea
          aria-label="Document text"
          rows={6}
          value={draft}
          onChange={(e) => edit(e.target.value)}
        />
        <Switch
          label="Share preview with Maya"
          checked={shared.includes(file)}
          onChange={() =>
            share(
              shared.includes(file)
                ? shared.filter((i) => i !== file)
                : [...shared, file],
            )
          }
        />
        <Button
          disabled={draft === files[file].at(-1)}
          onClick={() => {
            store(update(files, file, [...files[file], draft]));
            read(files[file].length);
            record("Revised " + catalog[file].title);
          }}
        >
          Save version
        </Button>
      </>
    ),
    Routine: (
      <>
        <TextField
          label="Name"
          value={form.title}
          onChange={(e) => revise({ ...form, title: e.target.value })}
        />
        <Select
          label="Trigger"
          value={form.when}
          items={["Every morning", "Every Friday", "When mail arrives"]}
          set={(v) => revise({ ...form, when: v })}
        />
        <textarea
          aria-label="Routine instructions"
          placeholder="What should the Rink do?"
          rows={4}
          value={form.body}
          onChange={(e) => revise({ ...form, body: e.target.value })}
        />
        <Switch
          label="Enabled"
          checked={form.enabled}
          onChange={() => revise({ ...form, enabled: !form.enabled })}
        />
        <div className="ws-spread">
          {rules[rule] && (
            <button
              className="ws-link"
              onClick={() => {
                record("Ran " + rules[rule].title + " · Preview");
                detail("");
              }}
            >
              Run now
            </button>
          )}
          <Button
            disabled={!form.title.trim()}
            onClick={() => {
              routines(
                rule === rules.length
                  ? [...rules, form]
                  : update(rules, rule, form),
              );
              detail("");
            }}
          >
            Save routine
          </Button>
        </div>
      </>
    ),
    "Account access": (
      <>
        <h2>{accounts[account].title}</h2>
        <p>
          {accounts[account].account} · {accounts[account].permission}
        </p>
        {rinks.map((n, i) => (
          <Switch
            key={i}
            label={n}
            checked={accounts[account].access.includes(i)}
            onChange={() => {
              const a = accounts[account];
              connect(
                update(accounts, account, {
                  ...a,
                  access: a.access.includes(i)
                    ? a.access.filter((j) => j !== i)
                    : [...a.access, i],
                }),
              );
            }}
          />
        ))}
        <button
          className="ws-link"
          onClick={() => {
            connect(
              update(accounts, account, { ...accounts[account], access: [] }),
            );
            detail("");
          }}
        >
          Revoke all access
        </button>
      </>
    ),
    "Add MCP server": (
      <>
        <TextField
          label="Server URL"
          type="url"
          placeholder="https://example.com/mcp"
          value={url}
          onChange={(e) => endpoint(e.target.value)}
        />
        <p>Preview only. No network request will be made.</p>
        <Button
          disabled={!url.trim()}
          onClick={() => {
            connect([
              ...accounts,
              {
                title: url,
                account: "Custom",
                permission: "MCP preview",
                access: [],
              },
            ]);
            endpoint("");
            detail("");
          }}
        >
          Add server
        </Button>
      </>
    ),
    "Dinner with Emi": (
      <>
        <Line
          title="Thursday, April 3"
          detail="7 PM · Kyoto time"
          icon={<img src={calendar} alt="" />}
        />
        <p>Invite Emi Chen at emi@example.com?</p>
        {decision ? (
          <strong>{decision} · Nothing sent</strong>
        ) : (
          <div className="ws-spread">
            {["Declined", "Approved"].map((d, i) => (
              <Button
                key={d}
                variant={i ? "solid" : "quiet"}
                onClick={() => {
                  decide(d);
                  record(d + " dinner invitation");
                }}
              >
                {i ? "Approve invite" : "Decline"}
              </Button>
            ))}
          </div>
        )}
      </>
    ),
    "Train times": (
      <p>
        {active === "You have control"
          ? "Departure selected in this preview."
          : "Take over " + rinks[1] + "’s screen to select a departure."}{" "}
        No tickets purchased.
      </p>
    ),
    "Example dialog": (
      <>
        <p>Keep this version in your Library?</p>
        <Button onClick={() => detail("")}>Done</Button>
      </>
    ),
  };
  const rinkForm = (
    <>
      <Switch
        label="Personal memory"
        checked={allow}
        onChange={() => permit(!allow)}
      />
      <TextField
        label="Rink name"
        value={identity}
        onChange={(e) => name(e.target.value)}
      />
      <textarea
        aria-label="Personality"
        rows={5}
        value={mind}
        placeholder="Describe how this Rink should work"
        onChange={(e) => describe(e.target.value)}
      />
      <Button
        disabled={!identity.trim()}
        onClick={() => {
          if (editingRink === rinks.length) {
            rename([...rinks, identity]);
            write([...instructions, mind]);
            remember([...memory, allow]);
          } else {
            rename(update(rinks, editingRink, identity));
            write(update(instructions, editingRink, mind));
            remember(update(memory, editingRink, allow));
          }
          detail("");
        }}
      >
        Save Rink
      </Button>
    </>
  );
  return (
    <div className="prototype">
      <div
        className="shell ws"
        data-scene={theme}
        data-ghoul={dark ? "dark" : "light"}
        data-page={page}
      >
        {rail && !large && (
          <>
            <button
              className="ws-scrim"
              aria-label="Dismiss menu"
              onClick={() => openRail(false)}
            />
            <aside>
              <div className="brand">
                <Fold />
                Rinkie
              </div>
              {pages.map((n, i) => {
                const I = icons[i];
                return (
                  <div key={n}>
                    {[0, 3, 6, 10].includes(i) && (
                      <div className="section">
                        {groups[[0, 3, 6, 10].indexOf(i)]}
                      </div>
                    )}
                    <button
                      className="nav"
                      aria-pressed={page === n}
                      onClick={() => go(n)}
                    >
                      <I />
                      {n}
                      {n === "Notifications" && !seen && (
                        <small className="end">3</small>
                      )}
                      {n === "Search" && <small className="end">⌘ K</small>}
                    </button>
                  </div>
                );
              })}
            </aside>
          </>
        )}
        <main>
          <header>
            {!large && (
              <IconButton
                label="Navigation"
                variant="quiet"
                onClick={() => openRail(!rail)}
              >
                <PanelLeft />
              </IconButton>
            )}
            <b>{page}</b>
            <span className="end" />
            <small>Local preview</small>
            <IconButton
              label="Toggle theme"
              variant="quiet"
              onClick={() => nightMode(!dark)}
            >
              {dark ? <Sun /> : <Moon />}
            </IconButton>
            <IconButton
              label="Search workspace"
              variant="quiet"
              onClick={() => go("Search")}
            >
              <Search />
            </IconButton>
          </header>
          <div className="ws-scroll" ref={content}>
            <div className="ws-content" key={page}>
              {views[page]}
            </div>
          </div>
        </main>
        <dialog
          aria-label={drawer || "Details"}
          ref={dialog}
          onCancel={() => detail("")}
        >
          <div className="ws-spread">
            <strong>{drawer}</strong>
            <IconButton
              label="Close details"
              variant="quiet"
              onClick={() => detail("")}
            >
              <X />
            </IconButton>
          </div>
          {panel[drawer] ?? rinkForm}
        </dialog>
      </div>
    </div>
  );
}
createRoot(document.getElementById("root")!).render(<Workspace />);
