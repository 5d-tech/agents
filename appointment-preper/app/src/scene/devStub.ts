// A stand-in for the scene host and the agent, for `vite dev` only. It answers
// scene.send the way the real agent should (see SYSTEM.md), with a short
// "thinking" delay, so the whole flow can be clicked through without an agent.
// It does not enforce the sandbox; test the real bridge with `aex run`.
import {
  EMPTY_STATE,
  HELP,
  PREP_STATE,
  type PrepState,
  REQUEST_REPORT,
  readStepSubmit,
  STEPS,
  type Step,
  SUBMIT_STEP,
  toJson,
} from "../contract";
import type {
  AgentEvent,
  JsonValue,
  SceneStatus,
  SceneWindowApi,
} from "./types";

const SUGGESTED_QUESTIONS = [
  "What could be causing this?",
  "Are there tests I should have?",
  "What warning signs should make me call you or go to the ER?",
  "How will we know if things are getting better?",
  "Do any of my current medicines need to change?",
];

const CHECKLIST: PrepState["checklist"] = [
  {
    id: "c1",
    title: "Bring all your medicine bottles",
    detail:
      "Put every pill bottle, inhaler and vitamin in one bag. Or bring the list from this app.",
    art: "pill-bottle",
    when: "Night before",
  },
  {
    id: "c2",
    title: "Bring your ID and insurance card",
    detail: "Keep them together in your wallet or purse.",
    art: "id-card",
    when: "Night before",
  },
  {
    id: "c3",
    title: "Write down your questions",
    detail:
      "Your questions are in your summary. Print it or keep it open on your phone.",
    art: "notebook",
    when: "Night before",
  },
  {
    id: "c4",
    title: "Wear loose, comfortable clothes",
    detail: "Sleeves you can roll up make blood pressure checks easier.",
    art: "clothing",
    when: "Morning of",
  },
  {
    id: "c5",
    title: "Bring your glasses or hearing aids",
    detail: "So you can read forms and hear the doctor clearly.",
    art: "glasses",
    when: "Morning of",
  },
  {
    id: "c6",
    title: "Arrive 15 minutes early",
    detail: "There is often paperwork at the front desk.",
    art: "clock",
    when: "At the visit",
  },
  {
    id: "c7",
    title: "Bring someone you trust, if you like",
    detail: "A second pair of ears can help you remember what was said.",
    art: "companion",
    when: "At the visit",
  },
];

const SAY = {
  welcome:
    "Hello. I'm here to help you get ready for your appointment. We'll go one small step at a time.",
  visit:
    "First, tell me a little about your visit. Who are you seeing, and when?",
  symptoms:
    "Now, tell me how you've been feeling. Use your own words — there are no wrong answers.",
  meds: "Next, let's list the medicines you take. Include vitamins and anything from the pharmacy shelf.",
  questions:
    "Here are some questions you might ask. Keep the ones you like, and add your own.",
  prep: "Here is your get-ready list. Tick things off as you go.",
  summary: "All done. Here is your summary to bring to your appointment.",
} satisfies Record<Step, string>;

/** Helpers for the gallery and for clicking through by hand. */
interface DevHelpers {
  urgent: () => void;
  clearUrgent: () => void;
  goto: (step: Step) => void;
  readOnly: () => void;
  /** Sends the state with `patch` applied, as June does after facts typed in chat. */
  agent: (patch: Partial<PrepState>) => void;
  /** Sends a `chalk` update, as June would: `__dev.chalk('<ellipse id="h" target="#next"/>')`. */
  chalk: (svg: string, extra?: Record<string, JsonValue>) => void;
}

declare global {
  interface Window {
    __dev?: DevHelpers;
  }
}

export function createDevStub(): SceneWindowApi {
  const eventListeners: ((event: AgentEvent, replay: boolean) => void)[] = [];
  const statusListeners: ((s: SceneStatus) => void)[] = [];
  let status: SceneStatus = { mode: "live", busy: false, visible: true };
  let state: PrepState = {
    ...EMPTY_STATE,
    say: { id: "say-0", text: SAY.welcome },
  };
  let sequence = 0;
  let line = 0;

  const setStatus = (next: Partial<SceneStatus>) => {
    status = { ...status, ...next };
    for (const listener of statusListeners) listener(status);
  };
  const emit = (name: string, data: JsonValue) => {
    sequence += 1;
    const event: AgentEvent = {
      sequence,
      payload: { type: "custom", sceneId: "dev", name, data },
    };
    for (const listener of eventListeners) listener(event, false);
  };
  const publish = (next: PrepState) => {
    state = next;
    emit(PREP_STATE, toJson(state));
  };
  const say = (text: string) => ({ id: `say-${++line}`, text });

  const respond = (name: string, data: JsonValue) => {
    const submit = name === SUBMIT_STEP ? readStepSubmit(data) : undefined;
    if (submit) {
      const { step } = submit;
      const next: PrepState = { ...state };
      if (submit.step === "visit") next.visit = submit.data;
      if (submit.step === "symptoms") next.symptoms = submit.data.symptoms;
      if (submit.step === "meds") {
        next.meds = submit.data.meds;
        next.allergies = submit.data.allergies;
      }
      if (submit.step === "questions") next.questions = submit.data.questions;
      if (submit.step === "prep") next.checklist = submit.data.checklist;
      const to = STEPS[Math.min(STEPS.indexOf(step) + 1, STEPS.length - 1)];
      next.step = to;
      if (to === "questions" && next.questions.length === 0)
        next.questions = SUGGESTED_QUESTIONS.map((text, i) => ({
          id: `q${i}`,
          text,
          selected: true,
        }));
      if (to === "prep" && next.checklist.length === 0)
        next.checklist = CHECKLIST;
      if (to === "summary") {
        next.focus = `${next.visit.kind ?? "Visit"} with ${next.visit.who || "your doctor"}${next.visit.reason ? ` about ${next.visit.reason}` : ""}.`;
        next.gaps = next.symptoms.some((s) => !s.onset)
          ? ["When did each symptom first start?"]
          : [];
      }
      next.say = say(SAY[to]);
      publish(next);
    } else if (name === HELP) {
      publish({
        ...state,
        say: say(
          `Take your time. On this page, fill in what you know and skip the rest — you can always come back. Press the big green button when you're ready.`,
        ),
      });
    } else if (name === REQUEST_REPORT) {
      publish({
        ...state,
        reportReady: true,
        say: say(
          "Your formal report is ready. You can find it in the chat as a download.",
        ),
      });
    }
  };

  // Gallery helpers: window.__dev.urgent() etc.
  window.__dev = {
    urgent: () =>
      publish({
        ...state,
        urgent: {
          title: "Please get help now",
          message: "Chest pain with trouble breathing needs care right away.",
        },
      }),
    clearUrgent: () => publish({ ...state, urgent: null }),
    goto: (step: Step) => publish({ ...state, step }),
    readOnly: () => setStatus({ mode: "readOnly" }),
    agent: (patch) => publish({ ...state, ...patch }),
    chalk: (svg, extra = {}) =>
      emit("chalk", { surface: "clear", ...extra, svg }),
  };

  return {
    onInit: (fn) => fn(null),
    onEvent: (fn) => {
      eventListeners.push(fn);
      // replay the current snapshot, as a real host replays the log
      queueMicrotask(() =>
        fn(
          {
            sequence: 0,
            payload: {
              type: "custom",
              sceneId: "dev",
              name: PREP_STATE,
              data: toJson(state),
            },
          },
          true,
        ),
      );
    },
    onStatus: (fn) => {
      statusListeners.push(fn);
      fn(status);
    },
    send: async (name, data) => {
      if (status.busy) throw new Error("not-ready-or-busy");
      sequence += 1;
      setStatus({ busy: true });
      setTimeout(() => {
        respond(name, data);
        setStatus({ busy: false });
      }, 1100);
      return { sequence };
    },
    saveFile: async (name, bytes) => {
      const copy =
        bytes instanceof ArrayBuffer
          ? bytes
          : new Uint8Array(
              bytes.buffer,
              bytes.byteOffset,
              bytes.byteLength,
            ).slice();
      const blob = new Blob([copy], { type: "application/pdf" });
      const a = document.createElement("a");
      a.href = URL.createObjectURL(blob);
      a.download = name;
      a.click();
      return { name };
    },
    minimize: async () => console.info("scene.minimize() (dev stub)"),
  };
}
