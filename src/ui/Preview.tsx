import { Icon } from "./parts";
import { LeavePanel, PushOnPanel, RecapPanel } from "./Today";

/** Temporary page for checking the new cards at phone size. Removed after the check. */
export function Preview() {
  const night = location.hash.includes("night");
  document.documentElement.dataset.night = night ? "on" : "off";
  return (
    <div className="app">
      <main className="screen" style={{ padding: 16 }}>
        <LeavePanel
          leave={{
            leaveAbs: 17 * 60,
            minutesToGo: 24,
            planPct: 100,
            truckPct: 94,
            chargeLine: "Truck at 94% and charging, about 18 min to its limit. Plan leaves at 100%.",
            chargeTone: "ok",
            first: { name: "Daytona Beach, FL", mile: 218, atAbs: 20 * 60 + 30, arrivePct: 23 },
          }}
        />
        <LeavePanel
          leave={{
            leaveAbs: 17 * 60,
            minutesToGo: -6,
            planPct: 100,
            truckPct: 80,
            chargeLine: "Truck at 80%, and its charge limit is 80%. Plan leaves at 100%.",
            chargeTone: "watch",
            first: { name: "Daytona Beach, FL", mile: 218, atAbs: 20 * 60 + 30, arrivePct: 23 },
          }}
        />
        <RecapPanel
          place="Jacksonville"
          recap={{
            arriveAbs: 22 * 60 + 52,
            planArriveAbs: 22 * 60 + 37,
            arriveGap: 15,
            departAbs: 17 * 60 + 5,
            planDepartAbs: 17 * 60,
            arrivePct: 30,
            planArrivePct: 20,
            miles: 318,
            planMiles: 318,
            charges: 1,
            planCharges: 1,
            roadMinutes: 347,
            planRoadMinutes: 337,
          }}
        />
        <PushOnPanel call={{ friHere: 8.8, friThere: 8.2, extraMin: 46, arriveThereAbs: 19 * 60 + 34, hotelBooked: true }} onOptions={() => {}} />
        <section className="panel">
          <div className="chips">
            <span className="chip live">
              <Icon name="bolt" size={13} /> 8 of 12 stalls open
            </span>
            <span className="chip alert">
              <Icon name="bolt" size={13} /> 1 of 12 stalls open
            </span>
          </div>
          <div className="drive-stalls live">
            <Icon name="bolt" size={15} /> 8 of 12 stalls open
          </div>
          <div className="drive-stalls watch">
            <Icon name="bolt" size={15} /> All 12 stalls busy
          </div>
        </section>
      </main>
    </div>
  );
}
