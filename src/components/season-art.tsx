// Still drawings for the Christmas theme. All are decoration, so screen readers skip them.

const STAR = "M12 2.5l2.8 6.2 6.7.7-5 4.5 1.4 6.6L12 17.1l-5.9 3.4 1.4-6.6-5-4.5 6.7-.7z";

export function Star() {
  return (
    <svg aria-hidden="true" className="season-star" fill="currentColor" viewBox="0 0 24 24">
      <path d={STAR} />
    </svg>
  );
}

export function StarRow() {
  return (
    <span aria-hidden="true" className="banner-stars">
      <Star /><Star /><Star />
    </span>
  );
}

function Reindeer({ x }: { x: number }) {
  return (
    <g transform={`translate(${x} 0)`}>
      <path d="M6 16c3-3 10-2.5 14-2.5 2 0 4-3 5.5-7 .6-1.5 2-2.2 3.5-1.8l4.5 2.3c1 .6.8 2-.4 2.2l-4 .3c-1 4-2.5 8-5.5 9.8-4 2-11 1.7-15 1.2C5.5 20 4.5 17.5 6 16z" fill="currentColor" stroke="none" />
      <path d="M6 16.5 3.5 14M27.5 4.8C26 3.5 24.5 3 23.5 1M26 3.5l-3.5.3M28.5 4.8c0-1.8.8-2.8 2.5-3.8M28.8 2.8l2.7.5" strokeWidth="1" />
      <path d="M9 19l-3.5 4.5L2 27M12 20l-2 5-4 4M20 20l5 3.5 4-.5M22 19l6 1.5 2.5 3" strokeWidth="1.5" />
    </g>
  );
}

export function Sleigh() {
  return (
    <svg aria-hidden="true" className="banner-sleigh" fill="none" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round" viewBox="0 0 170 32">
      {/* Sack, Santa, then the sleigh in front of them. */}
      <path d="M11 18c-3-5 0-9 4-9.5l1-2 3 .2v2c4 1 5 5 3.5 9.3z" fill="currentColor" stroke="none" />
      <path d="M25 19c-.5-5 2-8 5.5-8s6 3 6.5 8z" fill="currentColor" stroke="none" />
      <circle cx="31.7" cy="8.2" fill="currentColor" r="2.8" stroke="none" />
      <path d="M34.8 6.2C34 2.4 30 .8 25.5 3c2 .5 3 1.8 3.1 4.2z" fill="currentColor" stroke="var(--accent)" strokeWidth=".7" />
      <circle cx="25.2" cy="3.8" fill="currentColor" r="1.4" stroke="none" />
      <path d="M36 13.5l5 .5" strokeWidth="1.8" />
      <path d="M5 13c4 0 4.5 4.5 8 4.5h23c4 0 5-1.5 6-4 1 6-2 10.5-8 10.5H15C8 24 5 19 5 13z" fill="currentColor" stroke="none" />
      <path d="M16 24v4M33 24v4M8 28.5h33c4 0 6-2 5.5-5" strokeWidth="1.4" />
      <path d="M41 14c15 4 25 4 47 1.5M41 14c30 8 60 6 92 1.5" strokeWidth=".8" />
      <Reindeer x={78} />
      <Reindeer x={124} />
    </svg>
  );
}

// Pairs of needles leaning along a curved stem, shorter towards the tip.
const NEEDLES = Array.from({ length: 19 }, (_, index) => {
  const t = index / 18;
  const x = 6 + 112 * t;
  const y = 8 + 12 * t + 48 * t * t;
  const direction = Math.atan2(12 + 96 * t, 112);
  const length = 23 - 10 * t;
  return [-0.62, 0.62].map((turn) => {
    const angle = direction + turn;
    return `M${x.toFixed(1)} ${y.toFixed(1)}l${(length * Math.cos(angle)).toFixed(1)} ${(length * Math.sin(angle)).toFixed(1)}`;
  }).join("");
}).join("");

export function PineSprig({ corner }: { corner: "start" | "end" }) {
  return (
    <svg aria-hidden="true" className={`pine-sprig pine-sprig-${corner}`} fill="none" stroke="currentColor" strokeLinecap="round" strokeWidth="1.3" viewBox="0 -8 140 100">
      <path d="M6 8Q62 14 118 68" />
      <path d={NEEDLES} />
      <g fill="var(--accent)" stroke="none">
        <circle cx="34" cy="25" r="5" />
        <circle cx="45" cy="30" r="5" />
      </g>
    </svg>
  );
}

export function HeadingStar() {
  return <span aria-hidden="true" className="heading-star"><Star /></span>;
}
