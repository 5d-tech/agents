import type { PrepState } from "../contract";

/** Realistic sample data for the gallery and report previews. */
export const SAMPLE_STATE: PrepState = {
  step: "summary",
  focus:
    "New headaches over the past three weeks, mostly behind the left eye, that are making it hard to read and sleep.",
  visit: {
    who: "Dr. Patel, family doctor",
    kind: "New problem",
    date: "Tuesday, October 14",
    time: "10:30 AM",
    reason: "headaches",
  },
  symptoms: [
    {
      id: "s1",
      name: "Headache behind left eye",
      words: "throbbing, like a heartbeat behind my eye",
      onset: "About 3 weeks ago, after I started the new glasses",
      frequency: "4 or 5 days a week, lasts a few hours",
      triggers:
        "Worse when reading or on the computer. Better lying down in a dark room.",
      impact:
        "Stopped reading in the evening. Waking up at night twice a week.",
      severity: 6,
      areas: ["head"],
    },
    {
      id: "s2",
      name: "Feeling sick to my stomach",
      words: "queasy, mostly when the headache is bad",
      areas: ["stomach"],
      severity: 3,
    },
  ],
  meds: [
    {
      id: "m1",
      name: "Lisinopril",
      dose: "10 mg",
      howOften: "Once a day, morning",
    },
    {
      id: "m2",
      name: "Ibuprofen",
      dose: "200 mg",
      howOften: "When the headache is bad (3–4 times a week)",
    },
    { id: "m3", name: "Vitamin D", dose: "1000 IU", howOften: "Once a day" },
  ],
  allergies: ["Penicillin (rash)"],
  questions: [
    {
      id: "q1",
      text: "What could be causing these headaches?",
      selected: true,
    },
    {
      id: "q2",
      text: "Could my new glasses be part of this?",
      selected: true,
      mine: true,
    },
    {
      id: "q3",
      text: "Is it safe to keep taking ibuprofen this often?",
      selected: true,
    },
    {
      id: "q4",
      text: "What warning signs should make me call you or go to the ER?",
      selected: true,
    },
  ],
  checklist: [
    {
      id: "c1",
      title: "Bring all your medicine bottles",
      detail: "Put every pill bottle and vitamin in one bag.",
      art: "pill-bottle",
      when: "Night before",
    },
    {
      id: "c2",
      title: "Bring your ID and insurance card",
      detail: "Keep them together in your wallet.",
      art: "id-card",
      when: "Night before",
    },
    {
      id: "c3",
      title: "Bring your new glasses",
      detail: "The doctor may want to see them.",
      art: "glasses",
      when: "Morning of",
      done: true,
    },
    {
      id: "c4",
      title: "Arrive 15 minutes early",
      detail: "There is often paperwork at the front desk.",
      art: "clock",
      when: "At the visit",
    },
  ],
  gaps: [
    "Which side does the headache start on, or does it move?",
    "Have you had your eyes checked since the new glasses?",
  ],
};
