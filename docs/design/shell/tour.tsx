import { useEffect, useState, type ReactNode } from "react";
import {
  ArrowUpRight,
  Bookmark,
  ChevronDown,
  ChevronRight,
  Mic,
  Play,
  Search,
  Square,
  Undo2,
  CornerDownRight,
  ArrowUp,
  Ellipsis,
} from "lucide-react";
import gmail from "./images/gmail.webp";
import calendar from "./images/calendar.webp";
import github from "./images/github.svg";
import linear from "./images/linear.svg";
import kyoto from "./images/kyoto.webp";
import fuji from "./images/fuji.webp";
import tokyo from "./images/tokyo.webp";
import "./tour.css";

export const tourNames = [
  "Launch check",
  "Dinner with Emi",
  "Weekend research",
  "Travel journal",
  "Catch up",
  "Trip group",
  "Point and talk",
  "On the move",
];
const prompts = [
  "Check what’s left before Friday’s launch. Look through the team’s updates.",
  "Find a time for dinner with Emi in Kyoto. Show me the invitation before it goes out.",
  "Find a quiet weekend near Fuji. I might change my mind about where to stay.",
  "Put our Kyoto plans into a short travel journal. Keep the original too.",
  "I’ve been away for a few days. Where did we leave off?",
  "@Nova and @Atlas, can we make the lake trip work for everyone?",
  "Look at this photo with me. Which way do we walk to the pagoda?",
  "Can you pull up the hotel’s arrival details while I’m on the train?",
];
const sources = [
  [
    gmail,
    "Gmail",
    "Emi signed off on the copy",
    "The new welcome email reads well. Let’s ship it on Friday.",
    "Emi Chen · Product launch",
  ],
  [
    calendar,
    "Calendar",
    "Friday, 10:00 AM",
    "Launch review with Emi and Maya · 30 minutes, Chicago time.",
    "Team calendar",
  ],
  [
    github,
    "GitHub",
    "Checkout fix merged",
    "Pull request #248 passed all 12 checks. The fix is on main.",
    "studio / storefront",
  ],
  [
    linear,
    "Linear",
    "One issue still open",
    "Maya is testing the receipt layout on smaller phones.",
    "WEB-41 · Mobile receipt",
  ],
];
const lines = [
  "I found two stays near the north shore.",
  "The lakeside inn has a private bath and a view of Fuji.",
  "The cottage is quieter, but it’s a 25-minute walk from the bus.",
  "I’d choose the inn for a short weekend.",
];
const history = [
  ["Monday", "Emi confirmed the Kyoto dinner for 7 PM."],
  ["Tuesday", "The train to Mishima leaves at 9:33 AM."],
  ["Wednesday", "The lake inn can hold our room until Friday."],
  ["Today", "The hotel added a station pickup at 3 PM."],
];
const initial =
  "Take the afternoon train to Kyoto. Walk through Higashiyama before dinner.";
const revision =
  "Arrive in Kyoto before sunset. Walk the stone lanes of Higashiyama, then meet Emi for dinner at seven.";
const times = ["6:00 PM", "7:00 PM", "8:30 PM"];
const people = ["Atlas", "Nova", "Maya"];
const roles = [
  "Rink · Routes and timetables",
  "Rink · Local research",
  "Travel companion",
];
export function useTour(
  active: number,
  marks: ReactNode[],
  attachPoint: (src: string, caption: string) => void,
  open: (panel: string) => void,
  write: (text: string) => void,
  cite: (key: string) => void,
  mark: (key: string) => void,
  quoteHistory: (day: string, text: string) => void,
) {
  const [source, inspect] = useState(3);
  const [slot, pick] = useState(1),
    [decision, decide] = useState("");
  const [running, run] = useState(true),
    [cursor, advance] = useState(lines[0].length),
    [change, steer] = useState("");
  const script = lines.join(" ");
  const step = lines.filter(
    (_, i) => lines.slice(0, i + 1).join(" ").length <= cursor,
  ).length;
  useEffect(() => {
    if (active !== 2 || !running || cursor >= script.length) return;
    const id = setTimeout(
      () => advance(Math.min(script.length, cursor + 2)),
      140,
    );
    return () => clearTimeout(id);
  }, [active, running, cursor, script]);
  const [versions, save] = useState([initial, revision]),
    [draft, edit] = useState(revision),
    [compare, show] = useState(false);
  const [term, find] = useState(""),
    [saved, star] = useState([1]),
    [only, filter] = useState(false),
    [seen, read] = useState(false),
    [target, jump] = useState(-1);
  const [replies, reply] = useState<{ person: string; text: string }[]>([]);
  const [note, type] = useState("");
  const [person, mention] = useState("Nova");
  const [shared, share] = useState(false),
    [live, talk] = useState(false);
  const [point, aim] = useState<number[] | null>(null);
  const [who, profile] = useState(0);
  const [review, reviewInvite] = useState(false);
  const [more, showMore] = useState(false);
  const [pointFocus, move] = useState([50, 50]);
  function member(i: number, label = people[i]) {
    return (
      <button
        className="member"
        data-who={i}
        onClick={() => {
          profile(i);
          open(people[i]);
        }}
      >
        {marks[i]}
        {label}
      </button>
    );
  }
  function pointAt(coords: number[]) {
    aim(coords);
    move(coords);
    const [x, y] = coords;
    const artwork =
      '<svg xmlns="http://www.w3.org/2000/svg" width="880" height="587"><image width="880" height="587" href="' +
      kyoto +
      '"/><g transform="translate(' +
      x * 8.8 +
      " " +
      y * 5.87 +
      ')" fill="none" stroke-width="4"><circle r="24" stroke="#11284a"/><circle r="20" stroke="white"/></g></svg>';
    attachPoint(
      "data:image/svg+xml;charset=utf-8," + encodeURIComponent(artwork),
      "Kyoto · " + Math.round(x) + "% across, " + Math.round(y) + "% down",
    );
  }
  const matches = history
    .map(([day, text], i) => ({ day, text, i }))
    .filter(
      ({ day, text, i }) =>
        (!only || saved.includes(i)) &&
        (day + " " + text).toLowerCase().includes(term.toLowerCase()),
    );
  function showHistory(i = -1) {
    find("");
    filter(false);
    jump(i);
    open("Message history");
  }
  const [sheet, showSheet] = useState(false),
    [start, swipe] = useState<number | null>(null);
  const [added, add] = useState(false);
  useEffect(() => {
    showSheet(false);
    showMore(false);
    reviewInvite(false);
  }, [active]);
  const latest = versions.at(-1)!;
  const editor = (
    <div className="tour journalEditor">
      <img className="panorama" src={kyoto} alt="Kyoto at dusk" />
      <div className="lineUp">
        <b>Kyoto at dusk</b>
        <button onClick={() => show(!compare)}>
          {compare ? "Edit" : "Compare"}
        </button>
      </div>
      {compare ? (
        <>
          {versions.map((v, i) => (
            <div className="version" key={i}>
              <small>Version {i + 1}</small>
              <p>{v}</p>
              {v !== draft && (
                <button
                  onClick={() => {
                    edit(v);
                    show(false);
                  }}
                >
                  Use this version
                </button>
              )}
            </div>
          ))}
        </>
      ) : (
        <>
          <textarea
            aria-label="Journal text"
            rows={8}
            value={draft}
            onChange={(e) => edit(e.target.value)}
          />
          <button
            className="solid"
            disabled={draft === latest}
            onClick={() => save([...versions, draft])}
          >
            Save version
          </button>
        </>
      )}
    </div>
  );
  const mobileReply = () => {
    cite("Arrival");
    showSheet(false);
  };
  const finished = step === lines.length;
  const answers = [
    "Friday still looks good. The only open item is the mobile receipt. Maya’s testing it now.",
    "Thursday works for both of you. I’d suggest dinner at seven after your walk through Higashiyama.",
    "Checking lake stays against your train times.",
    "I moved the walk to sunset and added the dinner time. You can compare both versions.",
    "The inn is holding your room until Friday. The only thing left to confirm is your ride from the station.",
    "We can catch the 9:33 train to Mishima and still make the afternoon bus.",
    "The pagoda is straight ahead, above the rooftops. Tap a spot in your photo to attach it to a follow-up question.",
    "Your room is ready from 3 PM. The hotel sent these directions.",
  ];
  function sendReply() {
    if (note.trim()) {
      reply([...replies, { person, text: note }]);
      type("");
    }
  }
  const bodies: ReactNode[] = [
    <div className="connections">
      {sources.map(([icon, label, title, body, meta], i) => (
        <div key={label} data-cite={label + " update"}>
          <button
            className="service"
            aria-expanded={source === i}
            onClick={() => inspect(source === i ? -1 : i)}
          >
            <img className={i > 1 ? "mono" : ""} src={icon} alt="" />
            <b>{label}</b>
            <span>{title}</span>
            {source === i ? <ChevronDown /> : <ChevronRight />}
          </button>
          {source === i && (
            <div className="excerpt">
              <button
                className="textLink"
                aria-label={"Reply with " + label}
                onClick={() => cite(label + " update")}
              >
                {meta} <CornerDownRight />
              </button>
              <p>{body}</p>
            </div>
          )}
        </div>
      ))}
    </div>,
    <>
      <section className="eventDraft" data-cite="Invitation">
        <div className="dateLeaf">
          <small>APR</small>3
        </div>
        <div className="eventBody">
          <div className="eventHead">
            <img src={calendar} alt="Google Calendar" /> Dinner with Emi
          </div>
          <div>
            Thursday at{" "}
            {decision ? (
              <strong>{times[slot]}</strong>
            ) : (
              <label className="timeLink">
                {times[slot]}
                <ChevronDown />
                <select
                  aria-label="Dinner time"
                  value={slot}
                  onChange={(e) => {
                    pick(Number(e.target.value));
                    reviewInvite(false);
                  }}
                >
                  {times.map((t, i) => (
                    <option key={t} value={i}>
                      {t}
                    </option>
                  ))}
                </select>
              </label>
            )}{" "}
            in Kyoto
          </div>
          {decision ? (
            <p role="status">
              {decision}{" "}
              <button
                className="textLink"
                onClick={() => {
                  decide("");
                  reviewInvite(false);
                }}
              >
                Review again
              </button>
            </p>
          ) : review ? (
            <div className="reviewInvite">
              <p>
                Invite Emi Chen at <b>emi@example.com</b> for {times[slot]}{" "}
                Kyoto time?
              </p>
              <button
                className="confirmInvite"
                onClick={() => decide("Approved in preview · Nothing sent")}
              >
                Approve invite
              </button>
              <button onClick={() => decide("Declined · Nothing sent")}>
                Decline
              </button>
            </div>
          ) : (
            <button className="textLink" onClick={() => reviewInvite(true)}>
              Review invitation <ChevronRight />
            </button>
          )}
        </div>
      </section>
    </>,
    <>
      <div className="research">
        <img src={fuji} alt="Mount Fuji" />
        <div>
          <small>Lake Kawaguchi · April 4–6</small>
          <h2>North shore stays</h2>
        </div>
      </div>

      <div className="lineUp">
        <small>
          {finished
            ? "Comparison ready"
            : running
              ? [
                  "",
                  "Reading room details",
                  "Checking bus access",
                  "Comparing stays",
                ][step]
              : "Research stopped"}
        </small>
        <button
          onClick={() => {
            if (finished) advance(lines[0].length);
            run(finished || !running);
          }}
        >
          {finished ? <Undo2 /> : running ? <Square /> : <Play />}
          {finished ? "Replay" : running ? "Stop" : "Resume"}
        </button>
      </div>
      <div aria-live="polite" data-cite="Research">
        {script.slice(0, cursor)}
      </div>
      {change && <p className="excerpt">Follow-up · {change}</p>}
    </>,
    <>
      <button className="journalCover" onClick={() => open("Travel journal")}>
        <img src={kyoto} alt="" />
        <span>
          <small>April 1 · Japan · Version {versions.length}</small>
          <strong>Kyoto at dusk</strong>
        </span>
        <ArrowUpRight />
      </button>
      <p data-cite="Travel journal">{latest}</p>
    </>,
    <>
      <div className="recap">
        <p>
          Emi offered to{" "}
          <button className="textLink" onClick={() => showHistory(2)}>
            hold your room until Friday
          </button>
          . Today the hotel added a{" "}
          <button className="textLink" onClick={() => showHistory(3)}>
            3 PM pickup
          </button>
          .
        </p>
        <p>
          Your{" "}
          <button className="textLink" onClick={() => showHistory(1)}>
            9:33 AM train
          </button>{" "}
          leaves plenty of time. You still need to confirm the ride.
        </p>
      </div>
    </>,
    <div className="groupLog">
      <div className="turn">
        {member(0)}
        <p data-cite="Answer" data-label="Atlas">
          We can catch the <b>9:33 train to Mishima</b> and still make the
          afternoon bus. {member(1)}, is there somewhere to leave our bags?
        </p>
      </div>
      <div className="turn">
        {member(1)}
        <p data-cite="Nova">
          Yes, there are lockers by the ticket gates. {member(2)}, will you need
          a large one?
        </p>
      </div>
      <div className="turn">
        {member(2)}{" "}
        <button className="threadLink" onClick={() => open("Station lockers")}>
          ↳ {replies.length + 1} {replies.length ? "replies" : "reply"} to Nova
        </button>
        <p data-cite="Maya">
          Just a small one for me. I’m traveling light this time.
        </p>
      </div>
    </div>,
    <>
      <div
        className="photoHead"
        onBlur={(e) => {
          if (!e.currentTarget.contains(e.relatedTarget)) showMore(false);
        }}
      >
        <span>Higashiyama, Kyoto</span>
        <button
          aria-label="Photo and voice options"
          aria-expanded={more}
          onClick={() => showMore(!more)}
        >
          <Ellipsis />
        </button>
        {more && (
          <div
            className="photoOptions"
            onKeyDown={(e) => {
              if (e.key === "Escape") showMore(false);
            }}
          >
            <button
              onClick={() => {
                talk(!live);
                showMore(false);
              }}
            >
              {live ? "End voice preview" : "Preview voice conversation"}
            </button>
            <button
              onClick={() => {
                write("Is that the path up to the pagoda?");
                showMore(false);
              }}
            >
              Insert sample dictation
            </button>
            <button
              onClick={() => {
                share(!shared);
                showMore(false);
              }}
            >
              {shared ? "Stop sharing preview" : "Preview sharing this photo"}
            </button>
          </div>
        )}
      </div>
      {live && (
        <p>
          <Mic /> Voice preview · “Is that the path up to the pagoda?”
        </p>
      )}
      {shared && <p>Sharing preview · Only this photo is visible to Atlas.</p>}
      <button
        className="pointView"
        aria-label="Attach a spot on the photo"
        onClick={(e) => {
          const r = e.currentTarget.getBoundingClientRect();
          pointAt(
            e.detail
              ? [
                  (100 * (e.clientX - r.left)) / r.width,
                  (100 * (e.clientY - r.top)) / r.height,
                ]
              : pointFocus,
          );
        }}
        onKeyDown={(e) => {
          if (e.key.startsWith("Arrow")) {
            e.preventDefault();
            move(
              pointFocus.map((v, i) =>
                Math.max(
                  0,
                  Math.min(
                    100,
                    v +
                      (e.key === ["ArrowRight", "ArrowDown"][i]
                        ? 3
                        : e.key === ["ArrowLeft", "ArrowUp"][i]
                          ? -3
                          : 0),
                  ),
                ),
              ),
            );
          }
        }}
        data-cite="Screen selection"
      >
        <img src={kyoto} alt="Higashiyama lane" />
        {point && (
          <span
            className="spot"
            style={{ left: point[0] + "%", top: point[1] + "%" }}
          />
        )}
        <span
          className="focusSpot"
          style={{ left: pointFocus[0] + "%", top: pointFocus[1] + "%" }}
        />
      </button>
    </>,
    <>
      <div
        className="arrival"
        data-cite="Arrival"
        onTouchStart={(e) => swipe(e.touches[0].clientX)}
        onTouchEnd={(e) => {
          if (start !== null && e.changedTouches[0].clientX - start > 40)
            mobileReply();
          swipe(null);
        }}
      >
        <div className="photoHead">
          <span>Hotel Aoba · Tokyo</span>
          <button aria-label="Arrival options" onClick={() => showSheet(true)}>
            <Ellipsis />
          </button>
        </div>
        <img src={tokyo} alt="Tokyo in bloom" />
        <p>
          Take the east exit at Nakameguro. Follow the river for two blocks and
          look for the blue awning.
        </p>
      </div>
      {sheet && (
        <>
          <button
            className="tourShade"
            aria-label="Dismiss options"
            onClick={() => showSheet(false)}
          />
          <div
            className="phoneSheet"
            onKeyDown={(e) => {
              if (e.key === "Escape") showSheet(false);
            }}
          >
            <strong>Hotel Aoba</strong>
            <button autoFocus onClick={mobileReply}>
              <CornerDownRight />
              Reply with directions
            </button>
            <button
              onClick={() => {
                mark("Arrival");
                showSheet(false);
                add(true);
              }}
            >
              <Bookmark />
              Save to Library
            </button>
            <button
              onClick={() => {
                write("Can you show me the route from the station?");
                showSheet(false);
              }}
            >
              Ask about the route
            </button>
            <button onClick={() => showSheet(false)}>Cancel</button>
          </div>
        </>
      )}
      {added && <p>Saved to Library</p>}
    </>,
  ];
  const group = active === 5;
  return {
    group,
    formatMentions: group
      ? (text: string) =>
          text.split(/(?<![\w.])(@\w+)/g).map((part, i) => {
            const person = people.indexOf(part.slice(1));
            return i % 2 && person >= 0 ? (
              <span key={i}>{member(person, part)}</span>
            ) : (
              part
            );
          })
      : undefined,
    groupPrompt: (
      <>
        {member(1)} and {member(0)}, can we make the lake trip work for
        everyone?
      </>
    ),
    header: group ? (
      <button className="groupTitle" onClick={() => open("Trip group")}>
        <span>{marks}</span>
        <span className="rosterNames">Maya, Nova & Atlas</span>
        <span className="shortTitle">Trip group</span>
        <ChevronDown />
      </button>
    ) : null,
    tools:
      active === 4 ? (
        <button
          className="tourTool"
          onClick={() => showHistory()}
          aria-label="Search message history"
        >
          <Search />
        </button>
      ) : null,
    examples: tourNames.map((name, i) => ({
      name,
      prompt: prompts[i],
      busy: false,
      body: (
        <div className="tour" data-tour={i}>
          {i !== 5 && (
            <p data-cite="Answer" data-label="Atlas">
              {i === 4 ? (
                <>
                  Your lake stay is almost settled.{" "}
                  <button className="textLink" onClick={() => showHistory()}>
                    {seen ? "View conversation" : "2 unread messages"}
                  </button>
                </>
              ) : i === 3 ? (
                <>
                  I moved the walk to sunset and added the dinner time.{" "}
                  <button
                    className="textLink"
                    onClick={() => {
                      show(true);
                      open("Travel journal");
                    }}
                  >
                    Compare {versions.length} versions
                  </button>
                </>
              ) : (
                answers[i]
              )}
            </p>
          )}
          {bodies[i]}
        </div>
      ),
    })),
    onSend: (line: string) => {
      if (active === 2) {
        steer(line);
      }
    },
    panels: {
      "Travel journal": editor,
      "Trip group": (
        <div className="tour roster">
          {people.map((n, i) => (
            <div key={n}>
              {member(i)}
              <small>{roles[i]}</small>
            </div>
          ))}
        </div>
      ),
      [people[who]]: (
        <div className="tour">
          <p>{roles[who]}</p>
          <button
            className="textLink"
            onClick={() => {
              open("");
              write("@" + people[who] + " ");
            }}
          >
            Mention {people[who]} in the group
          </button>
        </div>
      ),
      "Station lockers": (
        <div className="tour threadPanel">
          {member(1)}
          <p>
            There are lockers by the ticket gates. Will you need a large one?
          </p>
          {member(2)}
          <p>Just a small one for me. I’m traveling light this time.</p>
          {replies.map((r, i) => (
            <p key={i} data-cite={"Thread " + i}>
              <b>You</b> {member(people.indexOf(r.person))} {r.text}
            </p>
          ))}
          <div className="replyBox">
            <select
              aria-label="Mention"
              value={person}
              onChange={(e) => mention(e.target.value)}
            >
              {people.map((n) => (
                <option value={n} key={n}>
                  @{n}
                </option>
              ))}
            </select>
            <input
              aria-label="Thread reply"
              placeholder="Reply"
              value={note}
              onChange={(e) => type(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter" && !e.nativeEvent.isComposing)
                  sendReply();
              }}
            />
            <button
              aria-label="Send thread reply"
              disabled={!note.trim()}
              onClick={sendReply}
            >
              <ArrowUp />
            </button>
          </div>
        </div>
      ),
      "Message history": (
        <div className="tour">
          <label className="historyFind">
            <Search />
            <input
              type="search"
              placeholder="Search messages"
              aria-label="Search messages"
              value={term}
              onChange={(e) => find(e.target.value)}
            />
          </label>
          <div className="lineUp">
            <button aria-pressed={only} onClick={() => filter(!only)}>
              Saved
            </button>
            <button onClick={() => read(!seen)}>
              {seen ? "Mark unread" : "Mark all read"}
            </button>
          </div>
          {!matches.length && <p>No matching messages</p>}
          {matches.map(({ day, text, i }) => (
            <div
              key={day}
              className="past"
              data-selected={target === i}
              data-cite={day}
            >
              <button
                title="Quote in conversation"
                onClick={() => {
                  open("");
                  jump(i);
                  quoteHistory(day, text);
                }}
              >
                <small>
                  {day}
                  {i >= 2 && !seen ? " · Unread" : ""}
                </small>
                {text}
              </button>
              <button
                aria-label={"Bookmark " + day}
                aria-pressed={saved.includes(i)}
                onClick={() =>
                  star(
                    saved.includes(i)
                      ? saved.filter((v) => v !== i)
                      : [...saved, i],
                  )
                }
              >
                <Bookmark />
              </button>
            </div>
          ))}
        </div>
      ),
    },
  };
}
