import { ArrowRight, Check, LockKeyhole, Pencil } from "lucide-react";
import { type Progress, type Report } from "../server/contracts";
import { activities, Heading } from "./questions";
import { difference, displayMass, massUnit, type Unit } from "./units";

export const sampleAnswers = {
  step: 5,
  version: 5,
  goal: "loss",
  sex: "Female",
  age: 34,
  heightCm: 165,
  weightKg: 68,
  targetKg: 62,
  activity: 2,
} as const;
export const sampleReport: Report = {
  version: 5,
  goal: "loss",
  weightKg: 68,
  targetKg: 62,
  bmi: 24.98,
  subscriptionStatus: "FREE",
  unlockRequired: true,
};

type Full = Extract<Report, { subscriptionStatus: "PAID" }>;
const date = (iso: string) =>
  new Date(iso).toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
    year: "numeric",
    timeZone: "UTC",
  });
function Chart({ data, unit }: { data: Full; unit: Unit }) {
  const { curve, weightKg, targetKg } = data;
  const start = Date.parse(curve[0].date),
    length = Date.parse(data.targetDate) - start;
  const low = Math.min(weightKg, targetKg),
    range = Math.abs(targetKg - weightKg);
  const points = curve.map(({ date, weightKg: w }) => [
    8 + (368 * (Date.parse(date) - start)) / length,
    range ? 98 - (80 * (w - low)) / range : 58,
  ]);
  const path = "M" + points.map((pair) => pair.join(" ")).join(" L");
  return (
    <svg
      className="chart"
      viewBox="0 0 384 116"
      role="img"
      aria-label={
        "Estimated weight from " +
        displayMass(weightKg, unit) +
        " to " +
        displayMass(targetKg, unit) +
        " " +
        massUnit(unit)
      }
    >
      <defs>
        <linearGradient id="fill" x2="0%" y2="100%">
          <stop stopColor="#d9f399" stopOpacity=".35" />
          <stop offset="1" stopColor="#d9f399" stopOpacity=".015" />
        </linearGradient>
      </defs>
      <path
        d="M8 18h368M8 58h368M8 98h368"
        stroke="#ffffff40"
        strokeDasharray="4 5"
      />
      <path d={path + " V116 H8Z"} fill="url(#fill)" />
      <path
        d={path}
        fill="none"
        stroke="#d9f399"
        strokeWidth="3.5"
        strokeLinejoin="round"
      />
      {points.map(([x, y], i) => (
        <circle
          key={i}
          cx={x}
          cy={y}
          r={i === 0 || i === points.length - 1 ? 5 : 2.5}
          fill={i === 0 ? "white" : "#d9f399"}
        >
          <title>
            {date(curve[i].date)} · {displayMass(curve[i].weightKg, unit)}{" "}
            {massUnit(unit)}
          </title>
        </circle>
      ))}
    </svg>
  );
}
type Props = {
  data: Report;
  answers: Extract<Progress, { step: 5 }>;
  sample: boolean;
  unit: Unit;
  unlock: () => void;
  edit: () => void;
};
export function Results({
  data: r,
  answers: a,
  sample,
  unit,
  unlock,
  edit,
}: Props) {
  const mass = (kg: number) => displayMass(kg, unit) + " " + massUnit(unit);
  const unlocked = r.subscriptionStatus === "PAID";
  return (
    <article className="report enter">
      <Heading
        title={
          sample
            ? "Sample wellness report"
            : unlocked
              ? "Your full report"
              : "Your wellness report"
        }
        sub={difference(r.weightKg, r.targetKg, unit)}
      />
      <p className="note">
        {a.sex} · Age {a.age} · {activities[a.activity]} per week
      </p>
      <div className="stats">
        <section>
          <span>Current BMI</span>
          <strong>{r.bmi.toFixed(2)}</strong>
        </section>
        <section>
          <span>Goal weight</span>
          <strong>{mass(r.targetKg)}</strong>
        </section>
      </div>
      <details>
        <summary>How was my BMI calculated?</summary>
        <p>Weight in kilograms divided by height in meters squared.</p>
        <p>
          {r.weightKg} kg ÷ ({Number((a.heightCm / 100).toFixed(4))} m)² ={" "}
          {r.bmi.toFixed(2)}
        </p>
      </details>
      {unlocked ? (
        <>
          <div className="panel">
            <div className="kicker">
              <Check size={16} />
              Full report unlocked
            </div>
            <h2>{r.dailyKcal.toLocaleString("en-US")} kcal/day</h2>
            <p>Estimated daily energy intake</p>
            <Chart data={r} unit={unit} />
            <div className="between">
              <span>
                <time dateTime={r.curve[0].date}>{date(r.curve[0].date)}</time>
                <b>{mass(r.weightKg)}</b>
              </span>
              <span>
                <time dateTime={r.targetDate}>{date(r.targetDate)}</time>
                <b>{mass(r.targetKg)}</b>
              </span>
            </div>
          </div>
          <p className="note center">
            {r.goal === "keep" ? "The last date is a check-in. " : ""}These
            estimates are for illustration only. They are not medical advice.
          </p>
        </>
      ) : (
        <>
          <div className="panel">
            <div className="kicker">
              <LockKeyhole size={16} />
              {sample ? "Sample data" : "Member preview"}
            </div>
            <h2>
              {sample ? "Ready for your own report?" : "See your full plan"}
            </h2>
            <p>
              {sample
                ? "This example uses fictional details. Your saved answers stay unchanged."
                : "Explore a daily energy estimate, a projected timeline and a weight chart."}
            </p>
            <button
              type="button"
              className="primary"
              onClick={sample ? edit : unlock}
            >
              {sample ? "Return to assessment" : "Unlock full report"}
              <ArrowRight size={20} />
            </button>
          </div>
          {!sample && (
            <p className="note center">
              Simulated payment · No charge or sign-up
            </p>
          )}
        </>
      )}
      {!sample && (
        <button type="button" className="link sample" onClick={edit}>
          <Pencil size={15} />
          Edit answers
        </button>
      )}
    </article>
  );
}
