import { shift, prettyDate } from "../lib/calendar";
import { clockLabel } from "../lib/metrics";
import { clarityLabels } from "../lib/journal";
import type { PersonalPattern } from "../lib/insights";
import { duration, delta } from "./pattern-copy";

type Bedtime = Extract<PersonalPattern, { id: "bedtime" }>;

function SleepTiming({ total: { early, late } }: Bedtime) {
  // Both bars use the same clock scale. If the time span is narrow, move
  // both labels outside it rather than distorting the length of the bar.
  const from = Math.min(early.bed, late.bed) - 30;
  const to = Math.max(early.wake, late.wake) + 30;
  const percent = (v: number) => (100 * v) / (to - from);
  const outside = [early, late].some((s) => percent(s.wake - s.bed) < 60);
  return (
    <div className="sleepTiming">
      {[early, late].map((s, i) => (
        <div key={i}>
          <div className="row">
            <span>{i === 0 ? "Earlier" : "Later"} bedtime</span>
            <strong>{duration(s.sleep)} asleep</strong>
          </div>
          <div className="timeLane" data-outside={outside || undefined}>
            <div
              className="timeSpan"
              style={{
                marginLeft: `${percent(s.bed - from)}%`,
                marginRight: `${percent(to - s.wake)}%`,
              }}
            />
            <span
              className="row"
              style={
                outside
                  ? undefined
                  : {
                      left: `${percent(s.bed - from)}%`,
                      right: `${percent(to - s.wake)}%`,
                    }
              }
            >
              <time>{clockLabel(s.bed)}</time>
              <time>{clockLabel(s.wake)}</time>
            </span>
          </div>
        </div>
      ))}
    </div>
  );
}

function Bars({
  rows,
}: {
  rows: { text: string; value: number; amount: string }[];
}) {
  return (
    <div className="patternBars">
      {rows.map(({ text, value, amount }) => (
        <div key={text}>
          <div className="row">
            <span>{text}</span>
            <strong>{amount}</strong>
          </div>
          <div className="patternTrack">
            <div style={{ width: `${value}%` }} />
          </div>
        </div>
      ))}
    </div>
  );
}

export function PatternChart({ item }: { item: PersonalPattern }) {
  switch (item.id) {
    case "bedtime":
      return <SleepTiming {...item} />;
    case "sleep": {
      const { loss, next } = item.total;
      const max = Math.max(loss, Math.abs(next));
      return (
        <Bars
          rows={[-loss, next].map((v, i) => ({
            text: i ? "Following night" : "Short night",
            value: (Math.abs(v) * 100) / max,
            amount: delta(v),
          }))}
        />
      );
    }
    case "steps":
      return (
        <table className="stepComparison">
          <thead>
            <tr>
              <th scope="col">Steps</th>
              <th scope="col">Night before</th>
              <th scope="col">Night after</th>
            </tr>
          </thead>
          <tbody>
            {[item.total.high, item.total.other].map((g, i) => (
              <tr key={i}>
                <th scope="row">
                  {i === 0 ? "10k or more" : "Under 10k"}
                  <small>{g.n} days</small>
                </th>
                <td>
                  {g.before.toFixed(1)} <small>bpm</small>
                </td>
                <td>
                  {g.after.toFixed(1)} <small>bpm</small>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      );
    case "hrv":
    case "clarity": {
      if (item.id === "hrv" && item.earlier && item.recent) {
        return (
          <div className="rateChart recurrence">
            <h3>Low HRV the following night</h3>
            <div className="rateLegend">
              <span>After low HRV</span>
              <span>After other nights</span>
            </div>
            {[item.earlier, item.recent].map((period, i) => (
              <div className="ratePeriod" key={i}>
                <span>{i ? "Last 90 days" : "Earlier"}</span>
                <div>
                  {[period.low, period.other].map((r, j) => (
                    <div className="rateValue" key={j}>
                      <span className="srOnly">
                        {j ? "After other nights" : "After low HRV"}
                      </span>
                      <div className="patternTrack">
                        <div style={{ width: `${r.percent}%` }} />
                      </div>
                      <strong>{r.percent}%</strong>
                      <small>
                        {r.count} of {r.n}
                      </small>
                    </div>
                  ))}
                </div>
              </div>
            ))}
          </div>
        );
      }
      const rows =
        item.id === "hrv"
          ? [item.total.low, item.total.other]
          : [item.total.late, item.total.other];
      return (
        <div className="rateChart">
          <h3>
            {item.id === "hrv" ? "Low HRV the next night" : "Foggy check-ins"}
          </h3>
          <Bars
            rows={rows.map((r, i) => ({
              text: i
                ? "After other nights"
                : item.id === "hrv"
                  ? "After low HRV"
                  : "After late bedtimes",
              value: r.percent,
              amount: `${r.percent}% · ${r.count} of ${r.n}`,
            }))}
          />
        </div>
      );
    }
  }
}

const signed = (value: number) => (value > 0 ? `+${value}` : String(value));
const date = (day: string) => prettyDate(day, "long");
function record(item: PersonalPattern, index: number) {
  switch (item.id) {
    case "bedtime": {
      const r = item.rows[index];
      return [
        ["Wake date", "Bedtime", "Asleep"],
        ...[r.early, r.late].map((d) => [
          date(d.date),
          clockLabel(d.bed),
          duration(d.sleep),
        ]),
      ];
    }
    case "sleep": {
      const r = item.rows[index];
      return [
        ["Wake date", "Asleep", "vs usual"],
        ...[r.sleep, r.next].map((v, i) => [
          date(shift(r.date, i)),
          duration(v),
          delta(v - r.usual),
        ]),
      ];
    }
    case "steps": {
      const r = item.rows[index];
      return [
        ["Day", "Steps", "Before", "After"],
        [
          date(r.date),
          r.steps.toLocaleString("en-US"),
          `${r.before} bpm`,
          `${r.after} bpm`,
        ],
      ];
    }
    case "hrv": {
      const r = item.rows[index];
      return [
        ["Wake date", "HRV", "vs usual"],
        ...[r.night, r.next].map((v, i) => [
          date(shift(r.date, i)),
          `${v.value} ms`,
          `${signed(v.change)} ms`,
        ]),
      ];
    }
    case "clarity": {
      const r = item.rows[index];
      return [
        ["Wake date", "Bedtime", "Clarity"],
        [date(r.date), clockLabel(r.bed), clarityLabels[r.rating - 1]],
      ];
    }
  }
}

export function PatternExample({
  item,
  index,
}: {
  item: PersonalPattern;
  index: number;
}) {
  const [header, ...rows] = record(item, index);
  return (
    <table className="patternExample">
      <thead>
        <tr>
          {header.map((column) => (
            <th scope="col" key={column}>
              {column}
            </th>
          ))}
        </tr>
      </thead>
      <tbody>
        {rows.map(([day, ...values]) => (
          <tr key={day}>
            <th scope="row">{day}</th>
            {values.map((value, i) => (
              <td key={header[i + 1]}>{value}</td>
            ))}
          </tr>
        ))}
      </tbody>
    </table>
  );
}
