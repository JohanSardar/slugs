import { useState } from "react";
import {
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Minus,
  Plus,
} from "lucide-react";
import "./rich.css";
export const responses = ["Original", "Story", "Compare", "Explore"] as const;
export type ResponseStyle = (typeof responses)[number];
export const initialResponse =
  responses.find(
    (x) => x === new URLSearchParams(location.search).get("rich"),
  ) ?? "Original";
const rates = [140, 185, 160];
const descriptions = [
  "A stone lane winding past a pagoda at dusk",
  "Snow on Mount Fuji framed by cherry blossoms",
  "Lanterns reflected in the Meguro River",
];
const dates = ["Apr 1–3", "Apr 4–5", "Apr 6"];
const nights = [3, 2, 1];
const names = ["Kyoto", "Lake Kawaguchi", "Tokyo"];
const headlines = [
  "Lanterns at dusk",
  "A slow morning by Fuji",
  "One last night in Tokyo",
];
const money = (n: number) => "$" + n.toLocaleString("en-US");
export function RichReply({
  style,
  places,
  evidence,
}: {
  style: ResponseStyle;
  places: { src: string; plan: string }[];
  evidence: React.ReactNode;
}) {
  const [stop, choose] = useState(1);
  const [rooms, setRooms] = useState(1);
  const costs = rates.map((r, i) => r * nights[i] * rooms);
  const total = costs.reduce((a, b) => a + b);
  const summary =
    "I’d spend three nights in Kyoto, two by Lake Kawaguchi and the last in Tokyo. That leaves a full day at the lake and an easy trip to Haneda for your 5:20 PM flight.";
  const notes = (i: number) => (
    <div className="stayNotes" data-cite={names[i] + " plan"}>
      {places[i].plan}
    </div>
  );
  return (
    <section className="richReply" data-rich={style}>
      {style === "Story" && <h2>Six nights under the blossoms</h2>}
      <p data-cite="Answer" data-label="Atlas">
        {summary}
      </p>
      {style === "Story" ? (
        <>
          <div className="storyPhotos">
            {places.map((p, i) => (
              <button
                key={i}
                aria-label={"Read about " + names[i]}
                aria-pressed={stop === i}
                onClick={() => choose(i)}
              >
                <img src={p.src} alt={descriptions[i]} />
                <span>{names[i]}</span>
                <small>{dates[i]}</small>
              </button>
            ))}
          </div>
          {notes(stop)}
        </>
      ) : style === "Compare" ? (
        <>
          <div className="priceLine">
            <strong aria-live="polite">{money(total)}</strong>
            <span>Estimated lodging</span>
            <div className="roomCount">
              <button
                aria-label="Remove room"
                disabled={rooms === 1}
                onClick={() => setRooms(rooms - 1)}
              >
                <Minus />
              </button>
              {rooms} {rooms === 1 ? "room" : "rooms"}
              <button aria-label="Add room" onClick={() => setRooms(rooms + 1)}>
                <Plus />
              </button>
            </div>
          </div>
          <div
            className="costBand"
            role="img"
            aria-label={names
              .map((n, i) => n + " " + money(costs[i]))
              .join(", ")}
          >
            {costs.map((c, i) => (
              <span key={i} style={{ flex: c }}>
                <small>{["Kyoto", "Fuji", "Tokyo"][i]}</small>
              </span>
            ))}
          </div>
          <table aria-label="Estimated lodging costs">
            <thead>
              <tr>
                <th>Stay</th>
                <th>Nights</th>
                <th>Per night</th>
                <th>Total</th>
              </tr>
            </thead>
            <tbody>
              {places.map((p, i) => (
                <tr
                  key={i}
                  data-cite={names[i] + " estimate"}
                  data-excerpt={
                    names[i] +
                    " · " +
                    nights[i] +
                    " nights · " +
                    money(costs[i])
                  }
                >
                  <th scope="row">
                    <img src={p.src} alt="" />
                    {names[i]}
                  </th>
                  <td>{nights[i]}</td>
                  <td>{money(rates[i] * rooms)}</td>
                  <td>{money(costs[i])}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <details className="math">
            <summary>
              <ChevronDown />
              How I calculated this
            </summary>
            <p>
              Sample rates in USD per room, before tax. Travel and meals are
              separate.
            </p>
            <pre data-cite="Lodging calculation">
              <code>
                {"(" +
                  rates.map((r, i) => r + " × " + nights[i]).join(" + ") +
                  ") × " +
                  rooms +
                  " = " +
                  money(total)}
              </code>
            </pre>
          </details>
        </>
      ) : (
        <>
          <div
            className="postcard"
            data-stop={stop}
            data-cite="Selected stop"
            data-excerpt={
              names[stop] + " · " + dates[stop] + " · " + places[stop].plan
            }
          >
            <img src={places[stop].src} alt={descriptions[stop]} />
            <div aria-live="polite">
              <small>
                {dates[stop]} · {names[stop]}
              </small>
              <h2>{headlines[stop]}</h2>
            </div>
            <nav aria-label="Trip photos">
              {[-1, 1].map((d) => (
                <button
                  key={d}
                  aria-label={d === 1 ? "Next stop" : "Previous stop"}
                  onClick={() =>
                    choose((stop + d + places.length) % places.length)
                  }
                >
                  {d === 1 ? <ChevronRight /> : <ChevronLeft />}
                </button>
              ))}
            </nav>
          </div>
          <div className="routeStrip">
            {names.map((n, i) => (
              <button
                key={n}
                aria-pressed={stop === i}
                onClick={() => choose(i)}
              >
                {n}
              </button>
            ))}
          </div>
          {notes(stop)}
        </>
      )}
      {style !== "Compare" && (
        <details className="estimate">
          <summary>
            <ChevronDown />
            {money(total)} estimated lodging · {rooms}{" "}
            {rooms === 1 ? "room" : "rooms"}
          </summary>
          {names.map((n, i) => (
            <div key={n} data-cite={n + " estimate"}>
              {n} · {nights[i]} × {money(rates[i] * rooms)}{" "}
              <b>{money(costs[i])}</b>
            </div>
          ))}
          <small>Sample rates in USD before tax.</small>
        </details>
      )}
      {evidence}
    </section>
  );
}
