import { Atlas } from "./examples";
export function Mark({ n }: { n: number }) {
  if (n === 0) return <Atlas />;
  return (
    <svg className={"mark mark" + n} viewBox="0 0 32 32" aria-hidden="true">
      {n === 2 ? (
        <g
          fill="none"
          stroke="currentColor"
          strokeWidth="2.8"
          strokeLinecap="round"
        >
          {[8, 15, 22].map((y) => (
            <path key={y} d={"M4 " + (y + 2) + "q6 -8 12 -2t12 -2"} />
          ))}
        </g>
      ) : (
        <g fill="currentColor">
          {Array.from({ length: n === 3 ? 11 : 8 }, (_, i) => (
            <ellipse
              key={i}
              cx="16"
              cy="7"
              rx={n === 3 ? 3.25 : 2.15}
              ry="6.8"
              transform={"rotate(" + (i * 360) / (n === 3 ? 11 : 8) + " 16 16)"}
            />
          ))}
        </g>
      )}
    </svg>
  );
}
