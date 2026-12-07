/**
 * Layout slots for the conditions engine.
 * Branch `conditions-engine` owns `src/conditions/` and should fill these
 * containers. This file only reserves the hooks. Do not implement weather,
 * traffic, or a live deadline here, and do not add files under src/conditions/.
 */
export function TrafficDelaySlot() {
  return <div data-conditions-slot="traffic-delay" className="conditions-slot" />;
}

export function WeatherBandsSlot() {
  return <div data-conditions-slot="weather-bands" className="conditions-slot" />;
}

export function TimelineAlertsSlot() {
  return <div data-conditions-slot="timeline-alerts" className="conditions-slot" />;
}

export function DecisionDeadlineSlot({ fallback }: { fallback: string }) {
  return (
    <div data-conditions-slot="decision-deadline" className="conditions-slot deadline">
      <p data-deadline-fallback>{fallback}</p>
    </div>
  );
}
