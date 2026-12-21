import { useEffect, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import { ArrowLeft, Clock, ShieldCheck, X } from "lucide-react";
import type { Progress, Report, StepBody } from "../server/contracts";
import { api, ApiFailure } from "./api";
import { Questions } from "./questions";
import { Results, sampleAnswers, sampleReport } from "./report";
import type { Unit } from "./units";
import "./style.css";

type Popup = "help" | "privacy" | "pay" | "reset";
const titles = {
  help: "About Stride",
  privacy: "Your saved answers",
  pay: "Unlock the full report",
  reset: "Start over?",
};
function Modal({
  name,
  close,
  confirm,
}: {
  name: Popup;
  close: () => void;
  confirm: () => void;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const d = ref.current!;
    d.showModal();
    return () => d.close();
  }, []);
  return (
    <dialog ref={ref} aria-labelledby="dialog-title" onCancel={close}>
      <button
        className="close"
        type="button"
        onClick={close}
        aria-label="Close"
      >
        <X size={20} />
      </button>
      <h2 id="dialog-title">{titles[name]}</h2>
      {name === "help" && (
        <>
          <p>
            These five steps turn your goal, measurements and activity level
            into a wellness report.
          </p>
          <p>
            Use fictional adult details. Go back to edit answers or return in
            this browser within seven days to pick up where you left off.
          </p>
        </>
      )}
      {name === "privacy" && (
        <>
          <p>
            Each completed step is saved on the server. An anonymous cookie
            gives this browser access for seven days from your first visit.
          </p>
          <p>
            Anyone using this browser profile can reopen your report. Clearing
            cookies removes access. The server checks hourly for expired records
            to delete.
          </p>
          <p>Use fictional details only.</p>
        </>
      )}
      {name === "pay" && (
        <>
          <p>
            This is a simulated checkout. No payment details are needed and you
            won’t be charged.
          </p>
          <ul>
            <li>Estimated daily energy intake</li>
            <li>Projected target or check-in date</li>
            <li>Weight chart based on your answers</li>
          </ul>
        </>
      )}
      {name === "reset" && (
        <p>
          This clears your saved answers and report. If you’ve unlocked the
          demo, you’ll still have access in this session.
        </p>
      )}
      {name === "pay" || name === "reset" ? (
        <>
          <button className="primary" onClick={confirm}>
            {name === "pay" ? "Simulate payment · $0" : "Clear and restart"}
          </button>
          <button className="link sample" onClick={close}>
            {name === "pay" ? "Keep free report" : "Cancel"}
          </button>
        </>
      ) : (
        <button className="primary" onClick={close}>
          Got it
        </button>
      )}
    </dialog>
  );
}
function Cover() {
  return (
    <aside className="cover" aria-label="Stride">
      <div className="brand">
        <svg viewBox="0 0 42 33" fill="currentColor" aria-hidden="true">
          <path d="M0 30 15 5h8L8 30zm13 0L30 2h8L21 30zm13 0 11-18h5L34 30z" />
        </svg>
        Stride
      </div>
      <div className="motto">
        <div className="tag">Wellness assessment</div>Find your
        <br />
        <em>own pace.</em>
      </div>
    </aside>
  );
}
type Notice = { message: string; recover?: "start" | "resume" };
function problem(e: unknown): Notice {
  if (e instanceof ApiFailure) {
    if (e.code === "SESSION_REQUIRED")
      return {
        message: "Your session has expired. Start a new session to continue.",
        recover: "start",
      };
    if (
      ["VERSION_CONFLICT", "STEP_OUT_OF_ORDER", "REPORT_NOT_READY"].includes(
        e.code,
      )
    )
      return {
        message:
          "Your saved answers changed. Load the latest version to continue.",
        recover: "resume",
      };
    return { message: e.message };
  }
  return {
    message:
      "We couldn’t confirm the request. Check your connection and try again.",
  };
}
function App() {
  const [progress, setProgress] = useState<Progress>();
  const [report, setReport] = useState<Report>();
  const [page, setPage] = useState(1);
  const [sample, setSample] = useState(false);
  const [unit, setUnit] = useState<Unit>(() => {
    try {
      return localStorage.getItem("stride-unit") === "imperial"
        ? "imperial"
        : "metric";
    } catch {
      return "metric";
    }
  });
  const [popup, setPopup] = useState<Popup>();
  const [notice, setNotice] = useState<Notice>();
  const [busy, setBusy] = useState("");
  const sending = useRef(false);
  const display = sample ? 6 : page;
  const ready = !!progress;
  useEffect(() => {
    try {
      localStorage.setItem("stride-unit", unit);
    } catch {
      /* Preference is optional. */
    }
  }, [unit]);
  useEffect(() => {
    if (ready) {
      window.scrollTo(0, 0);
      document.querySelector("h1")?.focus({ preventScroll: true });
    }
  }, [display, ready, report?.subscriptionStatus]);
  async function run(
    label: string,
    action: () => Promise<void>,
    recovery?: Notice["recover"],
  ) {
    if (sending.current) return;
    sending.current = true;
    setBusy(label);
    setNotice(undefined);
    try {
      await action();
    } catch (e) {
      const error = problem(e);
      setNotice({ ...error, recover: error.recover ?? recovery });
      if (e instanceof ApiFailure && e.field) {
        const id =
          e.field === "heightCm"
            ? unit === "metric"
              ? "height"
              : "feet"
            : ["targetKg", "weightKg"].includes(e.field)
              ? "mass"
              : e.field;
        requestAnimationFrame(() => document.getElementById(id)?.focus());
      }
    } finally {
      sending.current = false;
      setBusy("");
    }
  }
  async function show(p: Progress, next = p.step + 1) {
    if (next === 6) {
      let r: Report;
      try {
        r = await api.result();
      } catch (e) {
        const error = problem(e);
        setNotice(
          error.recover
            ? error
            : {
                message:
                  "Your answers are saved. We couldn’t load the report. Try loading it again.",
                recover: "resume",
              },
        );
        return;
      }
      if (r.version !== p.version)
        throw new ApiFailure("Updated answers", "VERSION_CONFLICT");
      setReport(r);
    } else setReport(undefined);
    setProgress(p);
    setPage(next);
    setSample(false);
  }
  function load(mode: "start" | "resume") {
    void run(
      "Loading your saved answers…",
      async () => show(await api[mode]()),
      mode === "resume" || progress ? mode : undefined,
    );
  }
  useEffect(() => {
    load("start");
  }, []);
  function save(step: StepBody) {
    void run(
      step.step === 5 ? "Preparing your report…" : "Saving…",
      async () => {
        const p = await api.save(step);
        await show(p, Math.min(step.step, p.step) + 1);
      },
    );
  }
  function confirm() {
    setPopup(undefined);
    if (!progress) return;
    if (popup === "reset")
      void run("Clearing answers…", async () =>
        show(await api.reset(progress.version)),
      );
    if (popup === "pay")
      void run("Unlocking your report…", async () => {
        try {
          await api.pay(progress.version);
        } catch (error) {
          if (error instanceof ApiFailure) throw error;
          // A lost response can follow a successful commit. Read before retrying.
          setNotice({
            message:
              "We couldn’t confirm the unlock. Reload your report to check its status.",
            recover: "resume",
          });
          return;
        }
        await show(progress);
      });
  }
  function move(next: number) {
    if (busy) return;
    setSample(false);
    setNotice(undefined);
    setPage(next);
    setReport(undefined);
  }
  const locked = !!notice?.recover;
  const feedback = notice ? (
    <div role="alert" className="msg">
      {notice.message}
      {(notice.recover || !progress) && (
        <button
          type="button"
          disabled={!!busy}
          className="primary"
          onClick={() => load(notice.recover ?? "start")}
        >
          {notice.recover === "start"
            ? "Start new session"
            : notice.recover
              ? "Load latest answers"
              : "Try again"}
        </button>
      )}
    </div>
  ) : null;
  const done = display === 6;
  return (
    <div className={display > 1 ? "inner" : ""}>
      <Cover />
      <main>
        <header>
          <div id="progress">
            {display > 1 && (
              <button
                className="back"
                type="button"
                disabled={!!busy || locked}
                aria-label="Back"
                onClick={() => move(sample ? 1 : page - 1)}
              >
                <ArrowLeft size={19} />
              </button>
            )}
            {!progress ? (
              "Stride"
            ) : done ? (
              sample ? (
                "Sample report"
              ) : (
                "Assessment complete"
              )
            ) : (
              <>
                Step {page} of 5
                <div className="steps" aria-hidden="true">
                  {[1, 2, 3, 4, 5].map((i) => (
                    <i key={i} className={i <= page ? "on" : ""} />
                  ))}
                </div>
              </>
            )}
          </div>
          <button
            type="button"
            id="help"
            aria-label="Help"
            onClick={() => setPopup("help")}
          >
            ?
          </button>
        </header>
        <div className="stage">
          {!progress ? (
            <div className="loading">
              {feedback ?? <h1>Welcome to Stride</h1>}
            </div>
          ) : sample ? (
            <Results
              data={sampleReport}
              answers={sampleAnswers}
              sample
              unit={unit}
              unlock={() => {}}
              edit={() => move(1)}
            />
          ) : page === 6 && report && progress.step === 5 ? (
            <div className="result">
              <fieldset disabled={!!busy || locked}>
                <Results
                  data={report}
                  answers={progress}
                  sample={false}
                  unit={unit}
                  unlock={() => setPopup("pay")}
                  edit={() => move(1)}
                />
              </fieldset>
              {feedback}
            </div>
          ) : (
            <Questions
              key={page + "-" + progress.version}
              page={page}
              progress={progress}
              unit={unit}
              setUnit={setUnit}
              save={save}
              preview={() => setSample(true)}
              clear={() => setNotice(undefined)}
              busy={!!busy}
              locked={locked}
              feedback={feedback}
            />
          )}
        </div>
        <footer>
          {!progress || progress.step === 0 || sample ? (
            <span>
              <Clock size={15} />
              About 1 min
            </span>
          ) : (
            <button
              type="button"
              disabled={!!busy || locked}
              onClick={() => setPopup("reset")}
            >
              Start over
            </button>
          )}
          <i />
          <button type="button" onClick={() => setPopup("privacy")}>
            <ShieldCheck size={16} />
            How data is saved
          </button>
        </footer>
        <div className="status" role="status">
          {busy}
        </div>
      </main>
      {popup && (
        <Modal
          name={popup}
          confirm={confirm}
          close={() => setPopup(undefined)}
        />
      )}
    </div>
  );
}
createRoot(document.getElementById("root")!).render(<App />);
