import { useEffect, useState } from "react";
import {
  CalendarDays,
  FileText,
  Plane,
  ShieldCheck,
  RotateCcw,
} from "lucide-react";
import gmail from "./images/gmail.webp";
import calendar from "./images/calendar.webp";
import notion from "./images/notion.svg";
import "./examples.css";
import { Airway } from "./scenes";

export function Atlas({ busy = false }: { busy?: boolean }) {
  return (
    <svg
      className={"mark mark0" + (busy ? " thinking" : "")}
      viewBox="0 0 32 32"
      aria-hidden="true"
    >
      <g className="pebble" fill="currentColor">
        <path
          fillRule="evenodd"
          d="M3 15Q4 9 11 5Q19 0 24 6Q29 11 30 20Q31 26 24 28Q18 30 8 28Q0 26 3 15Z M10 17a2 2 0 1 0 4 0v-2a2 2 0 1 0-4 0Z M19 17a2 2 0 1 0 4 0v-2a2 2 0 1 0-4 0Z"
        />
      </g>
      {busy &&
        [6, 16, 26].map((x) => (
          <circle key={x} cx={x} cy="16" r="3.2" fill="currentColor" />
        ))}
    </svg>
  );
}
export const exampleNames = [
  "Hotel reply",
  "Team calendar",
  "Return fare",
  "Launch deck",
  "Customer feedback",
];
export function useExamples() {
  const [connected, connect] = useState(false);
  const [mail, edit] = useState(
    "Hi Emi,\n\nCould you hold a lake-view room for two for April 4–6? Please confirm the total including breakfast.\n\nThanks!",
  );
  const [decision, decide] = useState("");
  const [slot, choose] = useState("11:30 AM");
  const [booked, book] = useState(false);
  const [fareState, refresh] = useState<"expired" | "checking" | "current">(
    "expired",
  );
  const fare = fareState === "current";
  // A local recording of the intermediate state for this sample only.
  useEffect(() => {
    if (fareState !== "checking") return;
    const timer = window.setTimeout(() => refresh("current"), 2200);
    return () => window.clearTimeout(timer);
  }, [fareState]);
  const [version, revise] = useState(false);

  const [metric, select] = useState("Comfort");
  const times = ["10:00 AM", "11:30 AM", "2:00 PM"];
  const findings = [
    ["Comfort", 79, "Lighter earcups made long calls more comfortable."],
    [
      "Battery",
      52,
      "Testers liked getting through the week on a single charge.",
    ],
    ["Fit", 34, "Several people asked for a smaller headband."],
  ] as const;
  return [
    {
      prompt:
        "Reply to the hotel about a room with a view. Let me review it first.",
      body: (
        <>
          {!connected ? (
            <>
              <p data-link="" data-cite="Answer" data-label="Atlas">
                Gmail signed out before I could read the hotel’s reply. Your
                trip details are still here.
              </p>
              <section className="sample" data-cite="Gmail sign-in">
                <b>
                  <img src={gmail} alt="" />
                  Gmail <small>Personal</small>
                </b>
                <p>Reconnect to continue this conversation.</p>
                <button onClick={() => connect(true)}>Reconnect Gmail</button>
              </section>
            </>
          ) : (
            <>
              <p data-link="" data-cite="Answer" data-label="Atlas">
                Emi has a lake-view room for both nights. I’ve asked for the
                full price in the draft.
              </p>
              <section className="sample" data-cite="Gmail draft">
                <b>
                  <img src={gmail} alt="" />
                  Gmail <small>Reply draft</small>
                </b>
                <div>To · Emi Tanaka &lt;emi@example.com&gt;</div>
                <details>
                  <summary>Re: April availability</summary>We have a lake-view
                  room available. Would you like us to hold it?
                </details>
                <textarea
                  aria-label="Email draft"
                  rows={6}
                  value={mail}
                  readOnly={!!decision}
                  onChange={(e) => edit(e.target.value)}
                />
                {!decision ? (
                  <div className="actions">
                    <button
                      disabled={!mail.trim()}
                      onClick={() =>
                        decide("Send preview confirmed · No email sent")
                      }
                    >
                      Preview send
                    </button>
                    <button
                      onClick={() => decide("Draft declined · No email sent")}
                    >
                      Decline
                    </button>
                  </div>
                ) : (
                  <div role="status">{decision}</div>
                )}
              </section>
            </>
          )}
        </>
      ),
    },
    {
      prompt:
        "Find half an hour for a design review with Jo and Maya on Friday.",
      body: (
        <>
          <p data-link="" data-cite="Answer" data-label="Atlas">
            Everyone’s free at three times. The middle one leaves a gap before
            lunch.
          </p>
          <section className="sample" data-link="" data-cite="Design review">
            <b>
              <img src={calendar} alt="" />
              Google Calendar <small>Work</small>
            </b>
            <div className="meeting">
              <span className="daypage" aria-hidden="true">
                MAR<strong>26</strong>
              </span>
              <div>
                <h3>Design review</h3>Friday, March 26 · 30 min · Chicago time
              </div>
            </div>
            <div className="actions">
              {times.map((t) => (
                <button
                  key={t}
                  data-link=""
                  data-cite={t}
                  data-label="Calendar"
                  disabled={booked}
                  aria-pressed={slot === t}
                  onClick={() => choose(t)}
                >
                  {t}
                </button>
              ))}
            </div>
            <div className="review">
              <CalendarDays />
              Jo, Maya and you · {slot}
            </div>
            <button onClick={() => book(!booked)}>
              {booked ? "Undo preview" : "Preview invitation"}
            </button>
            {booked && (
              <p role="status">
                Invitation prepared for {slot}. Nobody has been notified.
              </p>
            )}
          </section>
        </>
      ),
    },
    {
      prompt: "Can I still get the same flight home for $640?",
      busy: fareState === "checking",
      body: (
        <>
          <p data-link="" data-cite="Answer" data-label="Atlas">
            {fare
              ? "The same nonstop flight is now $668, up $28. The departure time hasn’t changed."
              : fareState === "checking"
                ? "I’m checking the same nonstop flight in economy."
                : "That price expired. I can check the same flight and fare class again."}
          </p>
          <section className="sample" data-link="" data-cite="Return flight">
            <b>
              <Plane />
              Haneda to Chicago <small>April 7</small>
            </b>
            <div className="flight">
              <strong>
                HND <small>5:20 PM</small>
              </strong>
              <span>
                <Airway />
                Nonstop
              </span>
              <strong>
                ORD <small>3:10 PM</small>
              </strong>
            </div>
            <div className="review" role="status">
              <s>$640</s> {fare ? "$668 · Economy" : "Quote expired"}
            </div>
            {fare ? (
              <details>
                <summary>Fare details</summary>One checked bag included.
                Nonrefundable. No purchase made.
              </details>
            ) : (
              <button
                disabled={fareState === "checking"}
                onClick={() => refresh("checking")}
              >
                <RotateCcw />
                {fareState === "checking"
                  ? "Refreshing price…"
                  : "Check fare again"}
              </button>
            )}
          </section>
        </>
      ),
    },
    {
      prompt: "Can you share the launch deck with the agency?",
      body: (
        <>
          <p data-link="" data-cite="Answer" data-label="Atlas">
            Slide 5 contains our internal revenue forecast. Should I make a copy
            without that slide?
          </p>
          <section className="sample" data-link="" data-cite="Launch plan v4">
            <b>
              <FileText />
              Launch plan v4.pdf <small>Original · 12 slides</small>
            </b>
            <details>
              <summary>Review slide 5</summary>Year one forecast · Internal
              planning only
            </details>
            {!version && (
              <button onClick={() => revise(true)}>
                Make a copy without slide 5
              </button>
            )}
          </section>
          {version && (
            <>
              <p data-cite="Revision" data-label="Atlas">
                I left the original intact. The copy has 11 slides and hasn’t
                been shared.
              </p>
              <section className="sample" data-cite="Launch plan v5">
                <b>
                  <FileText />
                  Launch plan v5.pdf <small>Agency copy</small>
                </b>
                <div className="review">
                  <ShieldCheck />
                  Slide 5 removed · Sharing off
                </div>
                <details>
                  <summary>Preview revised outline</summary>Overview, audience,
                  positioning, creative direction, launch schedule and appendix.
                </details>
              </section>
            </>
          )}
        </>
      ),
    },
    {
      prompt: "What did the headphone testers like most? Give me the numbers.",
      body: (
        <>
          <p data-link="" data-cite="Answer" data-label="Atlas">
            Comfort came up most often. People could wear the lighter headset
            through long calls.
          </p>
          <section className="sample" data-link="" data-cite="Test notes">
            <b>
              <img src={notion} alt="" />
              Test notes <small>80 responses</small>
            </b>
            {findings.map(([key, value]) => (
              <button
                className="metric"
                data-link=""
                data-cite={key}
                data-label="Test notes"
                data-excerpt={key + " · " + value + "%"}
                key={key}
                aria-pressed={metric === key}
                onClick={() => select(key)}
              >
                <span>{key}</span>
                <span>
                  <i style={{ width: value + "%" }} />
                </span>
                {value}%
              </button>
            ))}
            <p data-cite="Finding" data-label={metric}>
              {findings.find(([k]) => k === metric)?.[2]}
            </p>
            <details>
              <summary>How this was counted</summary>Share of testers mentioning
              each topic, rounded. One response can mention several topics.
            </details>
          </section>
        </>
      ),
    },
  ].map((item, i) => ({ ...item, name: exampleNames[i] }));
}
