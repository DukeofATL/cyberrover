import { Patch, Wordmark } from "./parts";

/** A look at logo and map marker options before they go into the app. Open with #preview. */

const W = 340;
const H = 200;
const ROUTE = "M30 190 C 90 150, 120 120, 170 100 S 260 50, 320 10";
const AT = { x: 170, y: 100 };

function MapFrame({ children, label }: { children: React.ReactNode; label: string }) {
  return (
    <div className="map" style={{ aspectRatio: `${W} / ${H}` }}>
      <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label={label}>
        <path d="M0 0 H340 V200 H0 Z" fill="var(--bg-1)" />
        <path d="M250 200 C 260 150, 300 120, 340 110 V200 Z" fill="var(--bg-0)" />
        <path d={ROUTE} fill="none" stroke="var(--text-1)" strokeWidth={3} strokeLinecap="round" />
        {children}
      </svg>
    </div>
  );
}

/** Option 1: the app icon itself, pinned above where you are. */
function BadgeMarker() {
  const s = 56;
  const bx = AT.x - s / 2;
  const by = AT.y - s - 12;
  return (
    <g>
      <circle cx={AT.x} cy={AT.y} r={5} fill="var(--accent)" stroke="var(--bg-0)" strokeWidth={2} />
      <path d={`M${AT.x - 6} ${by + s - 1} L${AT.x} ${AT.y - 6} L${AT.x + 6} ${by + s - 1} Z`} fill="var(--bg-0)" stroke="var(--line-hi)" strokeWidth={1.2} strokeLinejoin="round" />
      <rect x={bx} y={by} width={s} height={s} rx={12} fill="var(--bg-0)" stroke="var(--line-hi)" strokeWidth={1.2} />
      <rect x={AT.x - 5.5} y={by + s - 2} width={11} height={3} fill="var(--bg-0)" />
      <Patch master="large" className="mk" orbit="infinite" place={{ x: bx + 4, y: by + s / 2 - ((s - 8) * 45.74) / 180.23 / 2, width: s - 8 }} />
    </g>
  );
}

/** Option 2: the mark riding on the route line. */
function RideMarker() {
  const w = 64;
  const h = (w * 45.74) / 180.23;
  return (
    <g>
      <rect x={AT.x - w / 2 - 6} y={AT.y - h / 2 - 9} width={w + 12} height={h + 14} rx={(h + 14) / 2} fill="var(--bg-0)" stroke="var(--line-hi)" strokeWidth={1.2} />
      <Patch master="large" className="mk" orbit="infinite" place={{ x: AT.x - w / 2, y: AT.y - h / 2 - 2, width: w }} />
    </g>
  );
}

function Bar({ width, label }: { width: number; label: string }) {
  return (
    <div className="pv-row">
      <div className="pv-label">{label}</div>
      <header className="topbar pv-bar">
        <h1 className="brand">
          <span style={{ width, display: "inline-flex" }}>
            <Patch master="large" className="patch pv-patch" />
          </span>
          <Wordmark />
        </h1>
      </header>
    </div>
  );
}

export function Preview() {
  return (
    <div className="app pv">
      <h2 className="pv-h">Top bar logo</h2>
      <Bar width={56} label="Now: small ring, 56 wide" />
      <Bar width={76} label="A: icon mark, 76 wide" />
      <Bar width={96} label="B: icon mark, 96 wide" />
      <h2 className="pv-h">Map marker, ring spinning</h2>
      <div className="pv-label">1: Icon badge pinned above you</div>
      <MapFrame label="Badge marker">
        <BadgeMarker />
      </MapFrame>
      <div className="pv-label">2: Truck riding the line</div>
      <MapFrame label="Riding marker">
        <RideMarker />
      </MapFrame>
      <p className="pv-note">In the app the light runs three laps when your spot updates, then rests. Here it keeps going so you can see it.</p>
    </div>
  );
}
