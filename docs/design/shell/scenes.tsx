import { ArrowUpRight, MoveRight, Plane } from "lucide-react";
import "./scenes.css";

export function Fold() {
  return (
    <svg viewBox="0 0 32 32" className="fold" aria-hidden="true">
      {Array.from({ length: 9 }, (_, i) => (
        <rect
          key={i}
          x="13"
          y="1"
          rx="2.4"
          width="6"
          height="18"
          transform={`rotate(${i * 34 - 136} 16 16)`}
          fill={`var(--petal${Math.floor(i / 3)})`}
        />
      ))}
    </svg>
  );
}

export function Journey({
  places,
  open,
}: {
  places: { city: string; src: string; dates: string }[];
  open: () => void;
}) {
  return (
    <button
      className="journey"
      data-link=""
      data-cite="Japan in bloom"
      onClick={open}
    >
      <span className="cover">
        <span className="coverTitle">Japan in bloom</span>
        <span className="coverDate">
          April 1 – 7 <span>/</span> 3 stops
        </span>
        <ArrowUpRight />
      </span>
      <span className="stops">
        {places.map((place, i) => (
          <span
            key={place.city}
            data-link=""
            data-cite={place.city}
            data-excerpt={place.city + " · " + place.dates}
          >
            <img src={place.src} alt="" />
            <span>
              <b>{place.city}</b>
              <small>{place.dates}</small>
            </span>
            {i < places.length - 1 && <MoveRight />}
          </span>
        ))}
      </span>
    </button>
  );
}

export function Airway() {
  return (
    <svg className="airway" viewBox="0 0 200 46" aria-hidden="true">
      <path
        d="M3 39 Q100 -18 197 39"
        fill="none"
        stroke="currentColor"
        strokeDasharray="3 4"
      />
      <Plane
        x={88}
        y={0}
        width={24}
        height={24}
        transform="rotate(45 100 12)"
        fill="currentColor"
      />
    </svg>
  );
}
