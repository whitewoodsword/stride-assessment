import { useState, type ReactNode, type FormEvent } from "react";
import {
  ArrowRight,
  Check,
  ChevronRight,
  FileText,
  Sparkles,
  TrendingDown,
  TrendingUp,
  Waves,
} from "lucide-react";
import type { Progress, StepBody } from "../server/contracts";
import {
  type Unit,
  asCm,
  asKg,
  decimal,
  difference,
  displayMass,
  heightFields,
  massUnit,
} from "./units";

export const activities = [
  "No workouts",
  "1–2 workouts",
  "3–4 workouts",
  "5 or more workouts",
];
const goals = [
  ["loss", "Lose weight", "Set a target below my current weight", TrendingDown],
  ["keep", "Maintain weight", "Use my current weight as my goal", Waves],
  ["gain", "Gain weight", "Set a target above my current weight", TrendingUp],
] as const;
function Choice({
  icon,
  title,
  description,
  selected,
  choose,
}: {
  icon: ReactNode;
  title: string;
  description?: string;
  selected: boolean;
  choose: () => void;
}) {
  return (
    <button
      className="choice"
      type="button"
      aria-pressed={selected}
      onClick={choose}
    >
      <span className="icon">{icon}</span>
      <span>
        <strong>{title}</strong>
        {description && <small>{description}</small>}
      </span>
      {selected ? <Check size={20} /> : <ChevronRight size={20} />}
    </button>
  );
}
function Bars({ index }: { index: number }) {
  return (
    <svg aria-hidden="true" viewBox="0 0 24 24" width="24" height="24">
      {[0, 1, 2, 3].map((i) => (
        <rect
          key={i}
          x={2 + i * 6}
          y={17 - i * 4}
          width="3.6"
          height={5 + i * 4}
          rx="1.4"
          fill="currentColor"
          opacity={i <= index ? 1 : 0.2}
        />
      ))}
    </svg>
  );
}
export function Heading({ title, sub }: { title: string; sub: string }) {
  return (
    <>
      <h1 tabIndex={-1}>{title}</h1>
      <p className="lead">{sub}</p>
    </>
  );
}
type Props = {
  page: number;
  progress: Progress;
  unit: Unit;
  setUnit: (u: Unit) => void;
  save: (body: StepBody) => void;
  preview: () => void;
  clear: () => void;
  feedback: ReactNode;
  busy: boolean;
  locked: boolean;
};
export function Questions({
  page,
  progress: p,
  unit,
  setUnit,
  save,
  preview,
  clear,
  feedback,
  busy,
  locked,
}: Props) {
  const imperial = unit === "imperial";
  const goal = "goal" in p ? p.goal : undefined;
  const weight = "weightKg" in p ? p.weightKg : undefined;
  const target = "targetKg" in p ? p.targetKg : undefined;
  const keep = goal === "keep";
  const [sex, setSex] = useState("sex" in p ? p.sex : undefined);
  const [issue, setIssue] = useState("");
  const [original, setOriginal] = useState({
    cm: "heightCm" in p ? p.heightCm : undefined,
    kg: page === 4 ? target : weight,
  });
  const [input, setInput] = useState({
    age: "age" in p ? String(p.age) : "",
    ...heightFields(original.cm),
    mass:
      original.kg === undefined ? "" : String(displayMass(original.kg, unit)),
  });
  const cm = asCm(input, unit, original.cm);
  const kg = page === 4 && keep ? weight : asKg(input.mass, unit, original.kg);
  const validWeight = kg !== undefined && kg >= 30 && kg <= 250;
  const validHeight = cm !== undefined && cm >= 120 && cm <= 225;
  const version = p.version;
  const tip =
    page === 3 && validHeight && validWeight
      ? "Your BMI is " +
        (kg / (cm / 100) ** 2).toFixed(2) +
        ". See the breakdown in your report."
      : page === 4 &&
          validWeight &&
          weight &&
          (keep || (goal === "loss" ? kg < weight : kg > weight))
        ? difference(weight, kg, unit)
        : "";
  function field(
    id: keyof typeof input,
    label: string,
    suffix: string,
    hint: string,
    integer = false,
  ) {
    return (
      <div>
        <label htmlFor={id}>{label}</label>
        <div className="input">
          <input
            id={id}
            type="text"
            inputMode={integer ? "numeric" : "decimal"}
            autoComplete="off"
            maxLength={8}
            value={input[id]}
            placeholder={hint}
            onChange={(e) => {
              setIssue("");
              clear();
              setInput({ ...input, [id]: e.target.value });
            }}
          />
          <span>{suffix}</span>
        </div>
      </div>
    );
  }
  function fail(id: string, message: string) {
    setIssue(message);
    document.getElementById(id)?.focus();
  }
  function switchTo(next: Unit) {
    if (unit === next) return;
    if (
      page === 3 &&
      (imperial ? input.feet || input.inches : input.height) &&
      !validHeight
    )
      return fail(
        imperial ? "feet" : "height",
        "Check your height before switching units.",
      );
    if (input.mass && !validWeight)
      return fail("mass", "Check your weight before switching units.");
    setOriginal({ cm, kg });
    setInput({
      ...input,
      ...heightFields(cm),
      mass: kg === undefined ? "" : String(displayMass(kg, next)),
    });
    setUnit(next);
    setIssue("");
    clear();
  }
  const units = (
    <div className="unit">
      {(["metric", "imperial"] as const).map((u) => (
        <button
          key={u}
          type="button"
          onClick={() => switchTo(u)}
          aria-pressed={unit === u}
        >
          {u === "metric" ? "Metric" : "Imperial"}
        </button>
      ))}
    </div>
  );
  function submit(event: FormEvent) {
    event.preventDefault();
    if (locked || busy) return;
    if (page === 2) {
      if (!sex) return fail("Female", "Choose a sex to continue.");
      const age = decimal(input.age, 0);
      if (!age || age < 20 || age > 75)
        return fail("age", "Enter a whole age from 20 to 75.");
      return save({ step: 2, version, sex, age });
    }
    if (page !== 3 && page !== 4) return;
    if (page === 3 && !validHeight)
      return fail(
        imperial ? "feet" : "height",
        imperial
          ? "Enter 4 ft to 7 ft 4 in, with inches from 0 to 11."
          : "Enter a height from 120 to 225 cm, up to two decimals.",
      );
    if (!validWeight)
      return fail(
        "mass",
        imperial
          ? "Enter 66.1 to 551.2 lb, up to one decimal."
          : "Enter 30 to 250 kg, up to one decimal.",
      );
    if (page === 3 && validHeight)
      return save({ step: 3, version, heightCm: cm, weightKg: kg });
    if (page === 4 && weight !== undefined) {
      if (goal === "loss" && kg >= weight)
        return fail("mass", "Choose a weight below your current weight.");
      if (goal === "gain" && kg <= weight)
        return fail("mass", "Choose a weight above your current weight.");
      save({ step: 4, version, targetKg: kg });
    }
  }
  return (
    <form noValidate className="enter" onSubmit={submit} aria-busy={busy}>
      <fieldset disabled={busy || locked}>
        {page === 1 && (
          <>
            <Heading
              title="What’s your goal?"
              sub="Choose one to personalize your wellness report."
            />
            <div className="choices">
              {goals.map(([id, name, description, Icon]) => (
                <Choice
                  key={id}
                  icon={<Icon size={27} />}
                  title={name}
                  description={description}
                  selected={goal === id}
                  choose={() => save({ step: 1, version, goal: id })}
                />
              ))}
            </div>
            <button className="link sample" type="button" onClick={preview}>
              <FileText size={17} />
              Preview a sample report
            </button>
          </>
        )}
        {page === 2 && (
          <>
            <Heading
              title="A little about you."
              sub="Age and sex help estimate your daily energy needs."
            />
            <div className="fields">
              <fieldset>
                <legend>Sex</legend>
                <div className="sex">
                  {(["Female", "Male"] as const).map((value) => (
                    <button
                      key={value}
                      id={value}
                      type="button"
                      aria-pressed={sex === value}
                      onClick={() => {
                        setSex(value);
                        setIssue("");
                        clear();
                      }}
                    >
                      {value}
                    </button>
                  ))}
                </div>
              </fieldset>
              {field("age", "Age", "years", "34", true)}
            </div>
            <p className="note">
              Adults 20–75 · Please use fictional details for this demo.
            </p>
          </>
        )}
        {page === 3 && (
          <>
            <Heading
              title="Where are you starting?"
              sub="Enter your height and current weight for a quick BMI preview."
            />
            <div className="fields">
              {units}
              {imperial ? (
                <div className="inputs">
                  {field("feet", "Height", "ft", "5", true)}
                  {field("inches", "Inches", "in", "5", true)}
                </div>
              ) : (
                field("height", "Height", "cm", "165")
              )}
              {field(
                "mass",
                "Current weight",
                massUnit(unit),
                imperial ? "150" : "68",
              )}
            </div>
          </>
        )}
        {page === 4 && weight !== undefined && (
          <>
            <Heading
              title={keep ? "Keep it steady." : "What’s your goal weight?"}
              sub={
                "Your current weight is " +
                displayMass(weight, unit) +
                " " +
                massUnit(unit) +
                ". " +
                (keep
                  ? "We’ll use the same weight as your target."
                  : "Choose a target to see the difference.")
              }
            />
            <div className="fields">
              {units}
              {!keep &&
                field(
                  "mass",
                  "Goal weight",
                  massUnit(unit),
                  String(
                    displayMass(weight + (goal === "loss" ? -6 : 6), unit),
                  ),
                )}
            </div>
          </>
        )}
        {page === 5 && (
          <>
            <Heading
              title="How often do you exercise?"
              sub="Choose a typical week. This helps us factor in your activity level."
            />
            <div className="choices compact">
              {activities.map((label, i) => (
                <Choice
                  key={label}
                  icon={<Bars index={i} />}
                  title={label}
                  selected={p.step === 5 && p.activity === i}
                  choose={() => save({ step: 5, version, activity: i })}
                />
              ))}
            </div>
          </>
        )}
        {tip && (
          <div className="tip" aria-live="polite">
            <Sparkles size={18} />
            {tip}
          </div>
        )}
        {issue && (
          <p className="msg" role="alert">
            {issue}
          </p>
        )}
        {page >= 2 && page <= 4 && (
          <button className="primary" type="submit">
            {busy ? "Saving…" : "Continue"} <ArrowRight size={20} />
          </button>
        )}
      </fieldset>
      {feedback}
    </form>
  );
}
