import { describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import {
  asCm,
  asKg,
  decimal,
  difference,
  displayMass,
  heightFields,
} from "../src/units";
import { Results, sampleAnswers, sampleReport } from "../src/report";
import { Questions } from "../src/questions";
import { report, type Report } from "../server/contracts";
import { api } from "../docs/openapi";

describe("measurement entry", () => {
  it("accepts a comma decimal but refuses ambiguous or over-precise values", () => {
    expect(asKg("68,2", "metric")).toBe(68.2);
    for (const raw of ["", "68kg", "1e2", "68.01", "-70", "Infinity", "1.2.3"])
      expect(asKg(raw, "metric")).toBeUndefined();
    expect(decimal("34.5", 0)).toBeUndefined();
    expect(decimal("165.25", 2)).toBe(165.25);
  });
  it("converts changed imperial measurements and rejects twelve inches", () => {
    const values = { height: "", feet: "5", inches: "5" };
    expect(asCm(values, "imperial")).toBe(165.1);
    expect(asCm({ ...values, inches: "12" }, "imperial")).toBeUndefined();
    expect(asKg("150", "imperial")).toBe(68);
  });
  it("does not change metric answers after switching display units", () => {
    for (const cm of [120, 165, 171.56, 225])
      expect(asCm(heightFields(cm), "imperial", cm)).toBe(cm);
    for (const kg of [30, 68, 85.3, 250])
      expect(asKg(String(displayMass(kg, "imperial")), "imperial", kg)).toBe(
        kg,
      );
  });
  it("handles maintenance, loss and gain without floating-point artifacts", () => {
    expect(difference(68, 68, "imperial")).toBe("Maintain 149.9 lb");
    expect(difference(68, 62, "metric")).toBe(
      "Lose 6 kg · 8.82% of current weight",
    );
    expect(difference(65.1, 65.2, "metric")).toBe(
      "Gain 0.1 kg · 0.15% of current weight",
    );
  });
});
const noop = () => {};
function render(data: Report, sample = false) {
  return renderToStaticMarkup(
    <Results
      data={data}
      answers={sampleAnswers}
      sample={sample}
      edit={noop}
      unlock={noop}
      unit="metric"
    />,
  );
}
describe("assessment views", () => {
  it("prefills answers on edit and skips target entry for maintenance", () => {
    const props = {
      progress: sampleAnswers,
      unit: "metric" as const,
      clear: noop,
      setUnit: noop,
      preview: noop,
      save: noop,
      feedback: null,
      busy: false,
      locked: false,
    };
    const body = renderToStaticMarkup(<Questions {...props} page={3} />);
    expect(body).toContain('value="165"');
    expect(body).toContain('value="68"');
    const target = renderToStaticMarkup(
      <Questions
        {...props}
        progress={{ ...sampleAnswers, goal: "keep", targetKg: 68 }}
        page={4}
      />,
    );
    expect(target).toContain("Maintain 68 kg");
    expect(target).not.toContain("<input");
  });
  it("does not offer checkout in the example", () => {
    const preview = render(sampleReport, true);
    expect(preview).toContain("Return to assessment");
    expect(preview).not.toContain("Unlock full report");
  });
  it("only renders the energy and chart after a paid response", () => {
    const free = render(sampleReport);
    expect(free).toContain("Unlock full report");
    expect(free).not.toContain("kcal/day");
    expect(free).not.toContain('class="chart"');
    const examples =
      api.paths["/api/result"].get.responses[200].content["application/json"]
        .examples;
    const paid = render(report.parse(examples?.paid.value));
    expect(paid).toContain("1,889 kcal/day");
    expect(paid).toContain("Jun 7, 2027");
    expect(paid).toContain('class="chart"');
    expect(paid).not.toContain("Unlock full report");
  });
});
