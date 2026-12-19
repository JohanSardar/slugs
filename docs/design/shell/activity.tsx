import { useState, useEffect, useRef, useLayoutEffect } from "react";
import {
  ChevronDown,
  ChevronRight,
  TrainFront,
  Hotel,
  Pause,
  Play,
  Check,
  Monitor,
  Reply,
  RotateCcw,
  Square,
  MessagesSquare,
  ArrowUpRight,
  X,
  History,
} from "lucide-react";

import fuji from "./images/fuji.webp";
import "./activity.css";

export const activityLayouts = ["Branches", "Journal", "Monitor"] as const;
export const jobs = ["Checking train routes", "Finding lakeside stays"];
const tracks = [
  {
    title: "Kyoto to Kawaguchi",
    Icon: TrainFront,

    steps: [
      "Checking transfers at Mishima",
      "Comparing morning departures",
      "Found a direct train to Mishima",
      "Matching the bus to the train",
      "Checking the walk to the bus stop",
      "Allowing time for luggage",
      "09:33 train, then the 11:40 bus at Mishima",
    ],
  },
  {
    title: "Lakeside stays",
    Icon: Hotel,

    steps: [
      "Comparing lake-view rooms",
      "Checking rooms for April 4–6",
      "Found three rooms facing Fuji",
      "Comparing breakfast options",
      "Checking hotel cancellation terms",
      "Checking walking time from the station",
      "Two lake-view rooms with free cancellation",
    ],
  },
];
type Run = { step: number; mode: "running" | "paused" | "stopped" | "done" };
const fresh = (): Run => ({ step: 0, mode: "running" });
export function useActivity() {
  const [layout, select] = useState<(typeof activityLayouts)[number]>(
    () =>
      activityLayouts.find(
        (x) => x === new URLSearchParams(location.search).get("activity"),
      ) ?? "Journal",
  );
  const [runs, set] = useState(() => tracks.map(fresh));
  const [expanded, toggle] = useState(() => innerWidth >= 1060);
  const [detail, inspect] = useState<number | null>(null);
  const [held, hold] = useState<number | null>(null);
  const heldRef = useRef(held);
  useLayoutEffect(() => {
    heldRef.current = held;
  }, [held]);
  const [job, watch] = useState(0);
  useEffect(() => {
    const timers = tracks.map((track, i) =>
      window.setInterval(
        () => {
          set((old) => {
            const r = old[i];
            if (r.mode !== "running" || heldRef.current === i) return old;
            const step = r.step + 1;
            return old.map((v, j) =>
              i === j
                ? {
                    step,
                    mode: step === track.steps.length - 1 ? "done" : "running",
                  }
                : v,
            );
          });
        },
        i === 0 ? 6500 : 8000,
      ),
    );
    return () => timers.forEach(clearInterval);
  }, []);
  const state = runs.map((r, i) =>
    held === i && r.mode === "running" ? "held" : r.mode,
  );
  const running = state.filter((x) => x === "running").length;
  const status = state.includes("held")
    ? "You have control"
    : state.includes("paused")
      ? "Work paused"
      : state.every((x) => x === "done")
        ? "Search complete"
        : state.every((x) => x === "stopped")
          ? "Work stopped"
          : "Search ended";
  function change(i: number, mode: Run["mode"]) {
    set((old) => old.map((r, j) => (j === i ? { ...r, mode } : r)));
  }
  function restart(i: number) {
    set((old) => old.map((r, j) => (j === i ? fresh() : r)));
  }
  function description(i: number) {
    const current = tracks[i].steps[runs[i].step];
    switch (state[i]) {
      case "paused":
        return "Paused · " + current;
      case "held":
        return "You have control";
      case "stopped":
        return "Stopped";
      default:
        return current;
    }
  }
  const labels = ["Train search", "Hotel search"];
  const current = state.map((mode, i) => {
    if (mode === "running") return description(i);
    if (mode === "held")
      return i
        ? "You’re controlling the hotel search"
        : "You’re controlling the train search";
    if (mode === "done")
      return i ? "Two rooms with free cancellation" : "Train and bus matched";
    return labels[i] + " " + mode;
  });

  const [start] = useState(Date.now);
  const [events, record] = useState<
    { index: number; time: number; message: string }[]
  >([]);
  const [first, second] = current;
  useEffect(() => {
    const time = Math.floor((Date.now() - start) / 1000);
    record((previous) => {
      const changes = [first, second].flatMap((message, index) =>
        previous.find((event) => event.index === index)?.message === message
          ? []
          : [{ index, time, message }],
      );
      return changes.length ? [...changes, ...previous] : previous;
    });
  }, [first, second, start]);
  const brief = state.every((mode) => mode === "done")
    ? "Found a connection and two rooms with free cancellation"
    : running === 2
      ? runs.every((run) => run.step === 0)
        ? "Checking trains and lakeside stays"
        : (events[0]?.message ?? current[0])
      : current.join(" · ");
  return {
    events,
    layout,
    select,
    runs,
    state,
    job,
    watch,
    held,
    hold,
    expanded,
    toggle,
    detail,
    inspect,
    running,
    status,
    summary: brief,
    change,
    restart,
    description,
  };
}
type Activity = ReturnType<typeof useActivity>;
export function WorkLinks({
  activity: a,
  visible,
  onChoose,
}: {
  activity: Activity;
  visible: boolean;
  onChoose: (index: number) => void;
}) {
  return (
    <nav className="workLinks" aria-label="Atlas searches">
      {tracks.map(({ title, Icon }, i) => {
        const state = a.state[i];
        const Status =
          state === "paused"
            ? Pause
            : state === "done"
              ? Check
              : state === "stopped"
                ? Square
                : state === "held"
                  ? Monitor
                  : Icon;
        return (
          <button
            key={title}
            aria-pressed={visible && a.detail === i}
            onClick={() => onChoose(i)}
            title={a.description(i)}
          >
            <Status />
            <span>{title}</span>
            <span className="sr">{state}</span>
          </button>
        );
      })}
    </nav>
  );
}
type Props = {
  activity: Activity;
  computer: (i: number) => void;
  discuss?: (i: number) => void;
  reply?: (i: number) => void;
  panel?: boolean;
  close?: () => void;
};
export function ActivityView({
  activity: a,
  computer,
  reply,
  discuss,
  panel,
  close,
}: Props) {
  const layout = panel ? "Panel" : a.layout;
  const monitor = layout === "Monitor";
  const journal = layout === "Journal";
  function tools(i: number) {
    const mode = a.state[i],
      done = mode === "done" || mode === "stopped";
    return (
      <div className="workTools">
        {mode === "held" ? (
          <button onClick={() => a.hold(null)}>
            <Play />
            Hand back
          </button>
        ) : done ? (
          <button onClick={() => a.restart(i)}>
            <RotateCcw />
            Replay
          </button>
        ) : (
          <button
            onClick={() =>
              a.change(i, mode === "paused" ? "running" : "paused")
            }
          >
            {mode === "paused" ? (
              <>
                <Play />
                Resume
              </>
            ) : (
              <>
                <Pause />
                Pause
              </>
            )}
          </button>
        )}
        {reply && (
          <button onClick={() => reply(i)}>
            <Reply />
            Reply
          </button>
        )}
        {!done && (
          <button
            onClick={() => {
              if (a.held === i) a.hold(null);
              a.change(i, "stopped");
            }}
          >
            <Square />
            Stop
          </button>
        )}
        <button onClick={() => computer(i)}>
          <Monitor />
          Computer
        </button>
      </div>
    );
  }
  function history(i: number) {
    return (
      <ol className="workHistory">
        {tracks[i].steps.slice(0, a.runs[i].step + 1).map((s) => (
          <li key={s}>{s}</li>
        ))}
      </ol>
    );
  }
  function rows() {
    return tracks.map(({ title, Icon }, i) => {
      const open = a.detail === i;
      return (
        <div key={title} className="workBranch">
          <button
            className="workTitle"
            data-job={i}
            aria-expanded={open}
            onClick={() => a.inspect(open ? null : i)}
          >
            {a.state[i] === "done" ? <Check /> : <Icon />}
            <span>
              <b>{title}</b>
              <small>{a.description(i)}</small>
            </span>
            {open ? <ChevronDown /> : <ChevronRight />}
          </button>
          {open && (
            <div className="workDetails">
              {discuss && (
                <button className="discussJob" onClick={() => discuss(i)}>
                  <MessagesSquare />
                  Open conversation
                </button>
              )}
              {tools(i)}
              {!journal && history(i)}
            </div>
          )}
        </div>
      );
    });
  }
  const i = a.job;
  // Each search already shows its latest event in its row.
  const seen = new Set<number>();
  const past = a.events.filter(({ index }) => {
    if (a.detail !== null && a.detail !== index) return false;
    if (seen.has(index)) return true;
    seen.add(index);
    return false;
  });

  return (
    <div className="sideWork" data-place={layout}>
      {monitor && (
        <div className="sideTitle">
          <b>Live view</b>
          <button onClick={close} aria-label="Hide work">
            <X />
          </button>
        </div>
      )}
      {monitor ? (
        <>
          <div className="watchTabs">
            {tracks.map(({ Icon }, j) => (
              <button key={j} aria-pressed={i === j} onClick={() => a.watch(j)}>
                <Icon />
                {j ? "Rooms" : "Trains"}
              </button>
            ))}
          </div>
          <button
            className="watchScene"
            aria-label="Open search in Computer"
            onClick={() => computer(i)}
          >
            {i === 1 ? (
              <>
                <img src={fuji} alt="" />
                <span className="roomCaption">
                  Lake Kawaguchi
                  <small>
                    April 4–6 ·{" "}
                    {a.runs[1].step >= 4 ? "Free cancellation" : "Fuji view"}
                  </small>
                </span>
              </>
            ) : (
              <div className="railBoard">
                <small>
                  Tokaido Shinkansen <ArrowUpRight />
                </small>
                <div>
                  <span>
                    Kyoto<b>09:33</b>
                  </span>
                  <span className="railGlyph">
                    <TrainFront />
                  </span>
                  <span>
                    Mishima<b>11:10</b>
                  </span>
                </div>
                <small>
                  {a.runs[0].step >= 3
                    ? "11:40 bus to Kawaguchi"
                    : "Direct · 1 h 37 min"}
                </small>
              </div>
            )}
          </button>
          <div className="watchText">{a.description(i)}</div>
          {tools(i)}
          <button
            className="watchHistory"
            aria-expanded={a.detail === i}
            onClick={() => a.inspect(a.detail === i ? null : i)}
          >
            <History />
            History {a.detail === i ? <ChevronDown /> : <ChevronRight />}
          </button>
          {a.detail === i && history(i)}
        </>
      ) : (
        rows()
      )}
      {journal && past.length > 0 && (
        <details className="workLogGroup" key={a.detail ?? "all"}>
          <summary>
            <History />
            {a.detail === null
              ? "All activity"
              : a.detail === 0
                ? "Train history"
                : "Hotel history"}
            <ChevronRight />
          </summary>
          <ol className="workLog">
            {past.map(({ index, time, message }, n) => {
              const Icon = tracks[index].Icon;
              return (
                <li key={past.length - n}>
                  <time>
                    {Math.floor(time / 60)}:{String(time % 60).padStart(2, "0")}
                  </time>
                  {a.detail === null && <Icon />}
                  <span>{message}</span>
                </li>
              );
            })}
          </ol>
        </details>
      )}
    </div>
  );
}
