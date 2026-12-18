import { formatClock } from "../engine";
import { socBand } from "../engine/soc";
import type { DaySchedule, ScheduleStop } from "../rover/schedule";
import { maybeNode } from "../conditions/graph";
import { Icon } from "./parts";

/** Short stop name for the route strip: "Palm Coast" from "Palm Coast, FL", "Hotel" for an overnight. */
export function shortStop(stop: Pick<ScheduleStop, "kind" | "name" | "nodeId">): string {
  if (stop.kind === "depart" || stop.kind === "arrive") {
    const type = maybeNode(stop.nodeId)?.type;
    if (type === "hotel") return "Hotel";
    if (stop.nodeId === "ORIGIN") return "Home";
    if (stop.nodeId === "DEST") return "Bethany";
  }
  return stop.name
    .replace(/^Supercharger on the (\S+) side.*$/, "$1 charger")
    .replace(/^Florence SC.*$/, "Florence")
    .replace(/^Santee SC.*$/, "Santee")
    .replace(/\s*\(.*\)$/, "")
    .replace(/,\s*[A-Z]{2}\b.*$/, "")
    .replace(/\s+-\s+.*$/, "")
    .replace(/\s+Township$/, "");
}

/** The town for an overnight or an end: "Emporia" from "Hampton Inn Emporia VA". */
export function townOf(name: string): string {
  if (/^Home\b/.test(name)) return "Home";
  const inParens = /\(([^)]+)\)\s*$/.exec(name);
  const base = inParens ? inParens[1] : name;
  return base
    .replace(/^(Tru by Hilton|Hampton Inn( & Suites)?|Hilton Garden Inn|Home2 Suites( by Hilton)?)\s+/i, "")
    .replace(/\s+(Airport|I-\d+|Speedway).*$/, "")
    .replace(/[,\s]+[A-Z]{2}$/, "")
    .replace(/[–-].*$/, "")
    .trim();
}

/** A charge level as a whole percent, with a decimal when rounding would hide which side of a line it sits. */
export function socPct(soc: number, lines: number[] = []): string {
  const whole = Math.round(soc * 100);
  for (const line of lines) {
    const linePct = Math.round(line * 100);
    if (whole === linePct && Math.abs(soc - line) > 1e-4) return `${(Math.floor(soc * 1000) / 10).toFixed(1)}%`;
  }
  return `${whole}%`;
}

/** The sentence under the chart: where the day's low point is and how it sits against the buffer and the floor. */
export function lowestWords(schedule: DaySchedule): string {
  const { soc } = schedule;
  const stop = schedule.stops.find((s) => s.id === soc.lowestStopId) ?? schedule.stops[schedule.stops.length - 1];
  const short = shortStop(stop);
  const place = short === "Hotel" ? "the hotel" : short;
  const pct = socPct(soc.lowest, [soc.buffer, soc.floor]);
  const buffer = Math.round(soc.buffer * 100);
  const floor = Math.round(soc.floor * 100);
  switch (socBand(soc.lowest)) {
    case "under-floor":
      return `Lowest ${pct} at ${place}, under the ${floor}% floor.`;
    case "under-buffer":
      return `Lowest ${pct} at ${place}, under the ${buffer}% buffer and above the ${floor}% floor.`;
    default:
      return `Lowest ${pct} at ${place}, above the ${buffer}% buffer.`;
  }
}

const W = 326;
const TOP = 10;
const BOT = 112;
const TRACK = 156;

/**
 * Battery along the route: charge against miles with the buffer line, then the route below it with
 * each stop, an optional break and a decision marker where they fall. Everything comes from the schedule.
 */
export function BatteryRoute(props: {
  schedule: DaySchedule;
  /** Times shown on the strip, already shifted by tracking. */
  timeOf: (stop: ScheduleStop) => number;
  decision?: { mile: number; label: string } | null;
  /** Where the truck is now, in miles, when tracking. */
  atMile?: number | null;
}) {
  const { schedule } = props;
  const total = Math.max(1, schedule.totalMiles);
  const L = 10;
  const R = W - 10;
  const x = (mile: number) => L + ((R - L) * Math.max(0, Math.min(total, mile))) / total;
  const y = (soc: number) => BOT - ((BOT - TOP) * Math.max(0, Math.min(1, soc)));
  const { soc } = schedule;

  // The charge line: start, each stop in and out, the end.
  const pts: { m: number; s: number; label?: string; anchor: "start" | "end" | "middle"; dy: number }[] = [];
  const stops = schedule.stops;
  pts.push({ m: 0, s: stops[0].departSoc, label: socPct(stops[0].departSoc), anchor: "start", dy: -9 });
  for (const stop of stops.slice(1, -1)) {
    if (stop.kind !== "charge" && stop.kind !== "work") continue;
    pts.push({ m: stop.mile, s: stop.arriveSoc, label: socPct(stop.arriveSoc, [soc.buffer, soc.floor]), anchor: "end", dy: 15 });
    if (stop.departSoc - stop.arriveSoc > 0.005) pts.push({ m: stop.mile, s: stop.departSoc, label: socPct(stop.departSoc), anchor: "end", dy: -7 });
  }
  const last = stops[stops.length - 1];
  pts.push({ m: total, s: last.arriveSoc, label: socPct(last.arriveSoc, [soc.buffer, soc.floor]), anchor: "end", dy: 15 });
  const showFloor = soc.lowest < soc.buffer;
  // The buffer and floor are named in the legend above the chart, so nothing inside it needs to dodge them.
  const boxes: { x0: number; x1: number; y0: number; y1: number }[] = [];
  // The decision label sits just under the chart, over its marker, kept inside the strip; charge labels dodge it.
  const decisionLabel = props.decision
    ? (() => {
        const w = props.decision.label.length * 6.8;
        const x0 = Math.max(L, Math.min(R - w, x(props.decision.mile) - w / 2));
        return { x0, w, y: TRACK - 32 };
      })()
    : null;
  if (decisionLabel) boxes.push({ x0: decisionLabel.x0, x1: decisionLabel.x0 + decisionLabel.w, y0: decisionLabel.y - 11, y1: decisionLabel.y + 2 });
  // The charge line itself, so no label sits on it.
  const segs = pts.slice(1).map((p, i) => [x(pts[i].m), y(pts[i].s), x(p.m), y(p.s)] as const);
  const onLine = (b: { x0: number; x1: number; y0: number; y1: number }) =>
    segs.some(([ax, ay, bx, by]) => {
      for (let t = 0; t <= 1; t += 0.05) {
        const px = ax + (bx - ax) * t;
        const py = ay + (by - ay) * t;
        if (px > b.x0 - 2 && px < b.x1 + 2 && py > b.y0 - 2 && py < b.y1 + 2) return true;
      }
      return false;
    });
  // Each label tries its own spot, then the other side of its point, then the other end; it drops out only if all of them clash.
  const labelAt: ({ dy: number; anchor: "start" | "end" } | null)[] = pts.map((p) => {
    if (!p.label) return null;
    const w = p.label.length * 7.5;
    const other: "start" | "end" = p.anchor === "start" ? "end" : "start";
    const tries: { dy: number; anchor: "start" | "end" }[] = [
      { dy: p.dy, anchor: p.anchor as "start" | "end" },
      { dy: p.dy > 0 ? -7 : 15, anchor: p.anchor as "start" | "end" },
      { dy: p.dy, anchor: other },
      { dy: p.dy > 0 ? -7 : 15, anchor: other },
      { dy: 4, anchor: other },
    ];
    for (const t of tries) {
      const px = x(p.m) + (t.anchor === "start" ? 9 : -8);
      const x0 = t.anchor === "start" ? px : px - w;
      if (x0 < 0 || x0 + w > W) continue;
      const base = y(p.s) + t.dy;
      const box = { x0, x1: x0 + w, y0: base - 11, y1: base + 2 };
      if (box.y0 < -12 || box.y1 > BOT + 14) continue;
      if (boxes.some((b) => b.x0 < box.x1 && box.x0 < b.x1 && b.y0 < box.y1 && box.y0 < b.y1)) continue;
      if (onLine(box)) continue;
      boxes.push(box);
      return t;
    }
    return null;
  });
  const d = pts.map((p, i) => `${i === 0 ? "M" : "L"}${x(p.m).toFixed(1)} ${y(p.s).toFixed(1)}`).join(" ");
  const area = `${d} L${x(total).toFixed(1)} ${BOT} L${x(0).toFixed(1)} ${BOT} Z`;

  // Route strip nodes, with labels that never collide: breaks give way first.
  const nodes: { mile: number; kind: "start" | "opt" | "charge" | "work" | "hotel"; time: number; name: string }[] = [];
  stops.forEach((stop, i) => {
    const brk = schedule.breaks.find((b) => b.beforeStop === i)?.suggestion;
    if (brk) nodes.push({ mile: brk.mile, kind: "opt", time: brk.atAbs, name: brk.spot.name.replace(/\s+(County\s+)?(rest area|welcome center|service plaza|travel plaza).*$/i, "") });
    const kind = stop.kind === "depart" ? "start" : stop.kind === "arrive" ? "hotel" : stop.kind === "extra" ? "opt" : stop.kind;
    nodes.push({ mile: stop.mile, kind, time: props.timeOf(stop), name: shortStop(stop) });
  });
  // Where each node is drawn: at its mile, nudged apart so two icons never sit on top of each other.
  const GAP = 27;
  const px = nodes.map((n) => x(n.mile));
  for (let i = px.length - 2; i >= 0; i--) px[i] = Math.min(px[i], px[i + 1] - GAP);
  for (let i = 1; i < px.length; i++) px[i] = Math.max(px[i], px[i - 1] + GAP, L);
  if (px.length) px[0] = Math.max(px[0], L);
  const LABEL_W = 70;
  const labelled = new Set<number>();
  const order = nodes.map((n, i) => ({ n, i })).sort((a, b) => (a.n.kind === "opt" ? 1 : 0) - (b.n.kind === "opt" ? 1 : 0));
  for (const { i } of order) {
    const clash = [...labelled].some((j) => Math.abs(px[j] - px[i]) < LABEL_W);
    if (!clash) labelled.add(i);
  }

  const clock = (abs: number) => formatClock(abs).replace(/ (AM|PM)$/, "");
  return (
    <>
    <div className="batt-legend" aria-hidden="true">
      <span>
        <svg width="18" height="6" viewBox="0 0 18 6">
          <line x1="0" x2="18" y1="3" y2="3" className="bl-buffer" />
        </svg>
        {Math.round(soc.buffer * 100)}% buffer
      </span>
      {showFloor && (
        <span>
          <svg width="18" height="6" viewBox="0 0 18 6">
            <line x1="0" x2="18" y1="3" y2="3" className="bl-floor" />
          </svg>
          {Math.round(soc.floor * 100)}% floor
        </span>
      )}
    </div>
    <svg className="batt-chart" viewBox={`0 0 ${W} ${TRACK + 76}`} role="img" aria-label={`Battery along the route. ${lowestWords(schedule)}`}>
      <line x1={L} x2={R} y1={y(1)} y2={y(1)} stroke="var(--line)" strokeDasharray="2 4" />
      <line x1={L} x2={R} y1={y(0.5)} y2={y(0.5)} stroke="var(--line)" strokeDasharray="2 4" />
      <line x1={L} x2={R} y1={y(soc.buffer)} y2={y(soc.buffer)} className="bl-buffer" />
      {showFloor && <line x1={L} x2={R} y1={y(soc.floor)} y2={y(soc.floor)} className="bl-floor" />}
      <path d={area} fill="var(--charge)" fillOpacity={0.08} />
      <path d={d} fill="none" stroke="var(--charge)" strokeWidth={2} strokeLinejoin="round" />
      {pts.map((p, i) => (
        <g key={i}>
          <circle cx={x(p.m)} cy={y(p.s)} r={3.5} fill="var(--bg-0)" stroke="var(--charge)" strokeWidth={2} />
          {p.label && labelAt[i] != null && (
            <text
              x={x(p.m) + (labelAt[i]?.anchor === "start" ? 9 : -8)}
              y={y(p.s) + (labelAt[i]?.dy ?? p.dy)}
              fontSize={12}
              fontWeight={600}
              fill="var(--charge)"
              textAnchor={labelAt[i]?.anchor}
            >
              {p.label}
            </text>
          )}
        </g>
      ))}
      <line x1={L} x2={R} y1={BOT + 0.5} y2={BOT + 0.5} stroke="var(--line-hi)" />

      <rect x={L} y={TRACK - 3} width={R - L} height={6} rx={3} fill="var(--line-hi)" />
      {props.atMile != null && <rect x={L} y={TRACK - 3} width={Math.max(0, x(props.atMile) - L)} height={6} rx={3} fill="var(--text-3)" />}
      {props.decision && decisionLabel && (
        <g aria-hidden="true">
          <path d={`M${x(props.decision.mile)} ${TRACK - 28} l5 5 -5 5 -5 -5z`} fill="var(--watch)" />
          <line x1={x(props.decision.mile)} x2={x(props.decision.mile)} y1={TRACK - 18} y2={TRACK - 3} stroke="var(--watch)" strokeWidth={1.5} />
          <text x={decisionLabel.x0} y={decisionLabel.y} fontSize={12} fontWeight={600} fill="var(--watch)" textAnchor="start">
            {props.decision.label}
          </text>
        </g>
      )}
      {nodes.map((n, i) => {
        const cx = px[i];
        const anchor = i === 0 ? "start" : i === nodes.length - 1 ? "end" : "middle";
        const ox = i === 0 ? -9 : i === nodes.length - 1 ? 9 : 0;
        return (
          <g key={i}>
            {n.kind === "start" && (
              <>
                <circle cx={cx} cy={TRACK} r={9} fill="var(--bg-0)" stroke="var(--text-1)" strokeWidth={1.5} />
                <circle cx={cx} cy={TRACK} r={3.5} fill="var(--text-1)" />
              </>
            )}
            {n.kind === "opt" && (
              <g>
                <circle cx={cx} cy={TRACK} r={11} fill="var(--bg-0)" stroke="var(--text-2)" strokeWidth={1.25} strokeDasharray="3 3" />
                <g transform={`translate(${cx - 7} ${TRACK - 7})`} color="var(--text-2)">
                  <Icon name="baby" size={14} />
                </g>
              </g>
            )}
            {(n.kind === "charge" || n.kind === "work") && (
              <g>
                <circle cx={cx} cy={TRACK} r={13} fill="var(--bg-2)" stroke="var(--charge)" strokeWidth={2} />
                <g transform={`translate(${cx - 8} ${TRACK - 8})`} color="var(--charge)">
                  <Icon name={n.kind === "work" ? "live" : "bolt"} size={16} />
                </g>
              </g>
            )}
            {n.kind === "hotel" && (
              <g>
                <circle cx={cx} cy={TRACK} r={12} fill="var(--bg-0)" stroke="var(--text-1)" strokeWidth={1.5} />
                <g transform={`translate(${cx - 7} ${TRACK - 7})`} color="var(--text-1)">
                  <Icon name={n.name === "Home" ? "home" : "bed"} size={14} />
                </g>
              </g>
            )}
            {labelled.has(i) && (
              <>
                <text x={cx + ox} y={TRACK + 38} fontSize={15} fontWeight={600} fill={n.kind === "opt" ? "var(--text-2)" : "var(--text-1)"} textAnchor={anchor}>
                  {clock(n.time)}
                </text>
                <text x={cx + ox} y={TRACK + 55} fontSize={12} fill={n.kind === "opt" ? "var(--text-3)" : "var(--text-2)"} textAnchor={anchor}>
                  {n.name.length > 14 ? `${n.name.slice(0, 13)}…` : n.name}
                </text>
                <text x={cx + ox} y={TRACK + 71} fontSize={11} fill="var(--text-3)" fontFamily="var(--font-mono)" letterSpacing="0.1em" textAnchor={anchor}>
                  MI {Math.round(n.mile)}
                </text>
              </>
            )}
          </g>
        );
      })}
    </svg>
    </>
  );
}
