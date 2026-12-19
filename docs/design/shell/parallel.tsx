import { useRef, useState, useLayoutEffect } from "react";
import {
  TrainFront,
  Hotel,
  MessagesSquare,
  ArrowUpLeft,
  Pause,
  Play,
  RotateCcw,
  X,
  Paperclip,
  ArrowUp,
  type LucideIcon,
} from "lucide-react";
import { IconButton } from "@ghoul/ui";
import { Atlas } from "./examples";
import { useComposer } from "./composer";
import type { useActivity } from "./activity";
import fuji from "./images/fuji.webp";
import "./parallel.css";

export const arrangements = ["Side", "Tabs", "Split"] as const;
export type Arrangement = (typeof arrangements)[number];
export const initialArrangement = arrangements.find(
  (v) => v === new URLSearchParams(location.search).get("parallel"),
);
const topics = [
  {
    name: "Train options",
    short: "Trains",
    icon: TrainFront,
    question:
      "Could we leave Kyoto after breakfast and still get to the lake before dinner?",
    answer:
      "Yes. I’d take the 9:33 train to Mishima. That gives you half an hour to change to the bus.",
    result: "Kyoto 09:33 → Mishima 11:10 · Bus at 11:40",
  },
  {
    name: "Lakeside stays",
    short: "Stays",
    icon: Hotel,
    question: "Can we stay somewhere quiet with a view of Fuji?",
    answer:
      "I’d look on the north shore of Lake Kawaguchi. It’s quieter than the area by the station, and the mountain is across the water.",
    result: "Lake Kawaguchi · North shore · April 4–6",
  },
];
type Activity = ReturnType<typeof useActivity>;
type Props = {
  index: number;
  visible: boolean;
  mode: Arrangement;
  topic: number;
  select: (i: number) => void;
  close: () => void;
  activity: Activity;
  quote: (i: number, text: string) => void;
};
export function TopicTabs({
  mode,
  topic,
  select,
  close,
}: {
  mode: Arrangement;
  topic: number;
  select: (i: number) => void;
  close: () => void;
}) {
  function tab(i: number, Icon: LucideIcon, text: string, short: string) {
    return (
      <button
        key={i}
        aria-pressed={topic === i}
        aria-label={text}
        onClick={() => select(i)}
      >
        <Icon />
        <span>{text}</span>
        <span>{short}</span>
      </button>
    );
  }
  return (
    <nav className="topicTabs" aria-label="Conversations with Atlas">
      {mode === "Tabs" && tab(-1, MessagesSquare, "Japan in bloom", "Main")}
      {topics.map(({ name, short, icon }, i) => tab(i, icon, name, short))}
      <button
        className="end"
        aria-label="Close parallel view"
        title="Close parallel view"
        onClick={close}
      >
        <X />
      </button>
    </nav>
  );
}
export function ParallelPane({
  index: i,
  visible,
  mode,
  topic,
  select,
  close,
  activity,
  quote,
}: Props) {
  const t = topics[i];
  const [count, setCount] = useState(0);
  const mount = useRef<HTMLDivElement>(null);
  const file = useRef<HTMLInputElement>(null);
  const log = useRef<HTMLDivElement>(null);
  const composer = useComposer(
    i,
    mount,
    "Atlas about " + t.short.toLowerCase(),
    () => {},
  );
  const state = activity.state[i];
  const paused = state === "paused";
  const finished = state === "stopped" || state === "done";
  const command =
    state === "held"
      ? "Hand back"
      : finished
        ? "Replay"
        : paused
          ? "Resume"
          : "Pause";
  const Icon = finished ? RotateCcw : paused || state === "held" ? Play : Pause;
  const hasText = !!composer.text(i).trim();
  function send() {
    const value = composer.text(i);
    if (!value.trim()) return;
    composer.commit(count);
    setCount(count + 1);
  }
  useLayoutEffect(() => {
    if (log.current && count) log.current.scrollTop = log.current.scrollHeight;
  }, [count]);
  return (
    <section className="parallelPane" aria-label={t.name} hidden={!visible}>
      {mode === "Split" && (
        <div className="splitTitle">
          <t.icon />
          {t.name}
          {i === 1 && (
            <button
              className="end"
              onClick={close}
              aria-label="Return to main chat"
            >
              <ArrowUpLeft />
              Main chat
            </button>
          )}
        </div>
      )}
      {mode === "Side" && <TopicTabs {...{ mode, topic, select, close }} />}
      <div className="parallelLog" ref={log}>
        <div className="parallelText">
          <div className="author you">
            You <small>9:43 AM</small>
          </div>
          <div className="parallelPrompt">{t.question}</div>
          <div className="author">
            <Atlas />
            <span className="sr">Atlas</span>
          </div>
          <p>{t.answer}</p>
          {i === 0 ? (
            <div className="trainPlan">
              <div>
                <time>09:33</time>
                <span>Kyoto</span>
                <small>Shinkansen</small>
              </div>
              <div>
                <time>11:10</time>
                <span>Mishima</span>
                <small>30 min transfer</small>
              </div>
              <div>
                <time>11:40</time>
                <span>Lake bus</span>
                <small>To Kawaguchi</small>
              </div>
            </div>
          ) : (
            <figure className="stayPlan">
              <img src={fuji} alt="Mount Fuji" />
              <figcaption>
                North shore <small>April 4–6</small>
              </figcaption>
            </figure>
          )}
          <button className="bringBack" onClick={() => quote(i, t.result)}>
            <ArrowUpLeft />
            Cite in main chat
          </button>
          <div className="parallelStatus">
            <Atlas busy={state === "running"} />
            <span role="status">{activity.description(i)}</span>
            <button
              aria-label={command + " " + t.short}
              title={command}
              onClick={() => {
                if (state === "held") activity.hold(null);
                else if (finished) activity.restart(i);
                else activity.change(i, paused ? "running" : "paused");
              }}
            >
              <Icon />
            </button>
          </div>
          {Array.from({ length: count }, (_, index) => (
            <div key={index}>
              <div className="author you">You</div>
              <div className="parallelPrompt">{composer.message(index)}</div>
            </div>
          ))}
        </div>
      </div>
      <form
        aria-label={"Reply about " + t.short.toLowerCase()}
        onSubmit={(e) => {
          e.preventDefault();
          send();
        }}
      >
        <div className="compose">
          {composer.shelf}
          <div ref={mount} />
          <div className="line">
            <input
              hidden
              type="file"
              multiple
              ref={file}
              onChange={(e) => {
                composer.attach(e.target.files);
                e.target.value = "";
              }}
            />
            <IconButton
              type="button"
              variant="quiet"
              label="Attach to conversation"
              onClick={() => file.current?.click()}
            >
              <Paperclip />
            </IconButton>
            <t.icon />
            <span className="parallelTarget">{t.name}</span>
            <span className="end" />
            <IconButton
              label={"Send to " + t.short.toLowerCase()}
              type="submit"
              disabled={!hasText}
            >
              <ArrowUp />
            </IconButton>
          </div>
        </div>
      </form>
    </section>
  );
}
