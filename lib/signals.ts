// The same dictionary powers Trends, Overview and the file import allowlist.
export const mint = "#81e3c1",
  lilac = "#b6adff",
  peach = "#ffb78b",
  sky = "#84caff";
const pink = "#f39fba";

const core = {
  readiness: ["Readiness", "pts", mint],
  sleepScore: ["Sleep score", "pts", lilac],
  activity: ["Activity", "pts", peach],
  sleep: [
    "Sleep duration",
    "min",
    lilac,
    "Time asleep during the longest main sleep, excluding naps.",
  ],
  hrv: ["HRV", "ms", mint, "Average heart rate variability during main sleep."],
  rhr: [
    "Resting heart rate",
    "bpm",
    pink,
    "Lowest overnight heart rate reported by Oura. The app’s five-minute minimum can differ.",
  ],
  steps: ["Steps", "steps", sky],
  stress: [
    "Stress",
    "min",
    peach,
    "Time in Oura’s high stress zone while awake. This measures physical signals, which can differ from how you feel.",
  ],
  restored: [
    "Restored time",
    "min",
    mint,
    "Time awake in Oura’s most relaxed zone. Sleep is counted separately.",
  ],
};
const sleep = {
  deep: ["Deep sleep", "min", lilac],
  light: ["Light sleep", "min", sky],
  rem: ["REM sleep", "min", pink],
  awake: ["Time awake", "min", peach],
  efficiency: ["Sleep efficiency", "%", lilac],
  latency: ["Sleep latency", "min", sky],
  timeInBed: ["Time in bed", "min", mint],
  restless: ["Restless periods", "", peach],
  bedtime: [
    "Bedtime",
    "clock",
    lilac,
    "Start of the main sleep period, in local time. Bedtimes on either side of midnight are compared together.",
  ],
  wakeTime: [
    "Wake time",
    "clock",
    sky,
    "End of the main sleep period, in local time.",
  ],
  respiration: ["Respiratory rate", "br/min", mint],
  oxygen: [
    "Blood oxygen",
    "%",
    sky,
    "Oura’s average overnight oxygen saturation (SpO₂).",
  ],
  breathingDisturbance: [
    "Breathing disturbance",
    "pts",
    peach,
    "Oura’s overnight breathing disturbance index, on a scale from 0 to 100.",
  ],
  temperature: ["Temperature deviation", "°C", peach],
  tempTrend: [
    "Temperature trend",
    "°C",
    pink,
    "Oura’s smoothed temperature deviation.",
  ],
};
const heart = {
  meanHeart: ["Average sleeping HR", "bpm", pink],
  awakeHeart: [
    "Awake heart rate",
    "bpm",
    peach,
    "Average of heart rate samples Oura classifies as awake.",
  ],
  workoutHeart: [
    "Workout heart rate",
    "bpm",
    pink,
    "Average of all heart rate samples recorded during workouts.",
  ],
  dailyHeart: [
    "Daily heart rate",
    "bpm",
    pink,
    "Average of all recorded samples, including sleep and exercise. Sampling frequency varies.",
  ],
  lowestHeart: [
    "Daily low HR",
    "bpm",
    mint,
    "Lowest recorded heart rate sample during this calendar day.",
  ],
  peakHeart: [
    "Daily peak HR",
    "bpm",
    peach,
    "Highest recorded heart rate sample during this calendar day.",
  ],
  vascularAge: [
    "Cardiovascular age",
    "yr",
    lilac,
    "Oura’s estimate of vascular age.",
  ],
  pulseWave: ["Pulse wave velocity", "m/s", sky],
  vo2: [
    "VO₂ max",
    "ml/kg/min",
    mint,
    "Oura’s estimate on days with a reading.",
  ],
};
const movement = {
  activeCalories: ["Active energy", "kcal", peach],
  totalCalories: ["Total energy", "kcal", mint],
  activeMinutes: ["Active time", "min", sky, "Medium and high activity time."],
  sedentary: ["Sedentary time", "min", lilac],
  lowMinutes: ["Light activity", "min", mint],
  mediumMinutes: ["Moderate activity", "min", sky],
  highMinutes: ["High activity", "min", peach],
  restingTime: ["Resting time", "min", lilac],
  nonWear: [
    "Time off finger",
    "min",
    sky,
    "Time Oura reports the ring was not being worn.",
  ],
  inactivity: ["Inactivity alerts", "", pink],
  walkEquivalent: [
    "Walking equivalent",
    "km",
    mint,
    "Equivalent walking distance from energy use. This is not GPS distance.",
  ],
  activityTarget: ["Activity goal", "kcal", peach],
  ringWorkouts: [
    "Oura workouts",
    "sessions",
    mint,
    "Workouts recorded by Oura, including detected and manually entered activity. Separate from Hevy.",
  ],
  workoutMinutes: ["Oura workout duration", "min", peach],
  workoutCalories: ["Oura workout energy", "kcal", pink],
  workoutDistance: [
    "Oura workout distance",
    "km",
    sky,
    "Reported distance for workouts with a distance measurement.",
  ],
  sessions: [
    "Meditation sessions",
    "sessions",
    lilac,
    "Guided and unguided sessions recorded in Oura.",
  ],
  sessionMinutes: ["Session duration", "min", mint],
};
const recovery = {
  sleepRecovery: [
    "Nighttime recovery",
    "pts",
    lilac,
    "Nighttime recovery contribution to resilience.",
  ],
  dayRecovery: [
    "Daytime recovery",
    "pts",
    mint,
    "Daytime recovery contribution to resilience.",
  ],
  stressBalance: [
    "Stress load score",
    "pts",
    peach,
    "Stress contribution to resilience.",
  ],
  activityBalance: ["Activity balance", "pts", peach],
  bodyTempScore: ["Body temperature score", "pts", pink],
  hrvBalance: ["HRV balance", "pts", mint],
  priorDay: ["Previous day activity", "pts", peach],
  priorNight: ["Previous night score", "pts", lilac],
  recoveryIndex: ["Recovery index", "pts", mint],
  rhrScore: ["Resting HR score", "pts", pink],
  sleepBalance: ["Sleep balance", "pts", lilac],
  regularity: ["Sleep regularity", "pts", sky],
};
const sleepContributors = {
  deepScore: ["Deep sleep score", "pts", lilac],
  efficiencyScore: ["Efficiency score", "pts", mint],
  latencyScore: ["Latency score", "pts", sky],
  remScore: ["REM sleep score", "pts", pink],
  restfulness: ["Restfulness", "pts", peach],
  timing: ["Timing score", "pts", sky],
  totalSleepScore: ["Total sleep score", "pts", mint],
};
const activityContributors = {
  targets: ["Daily targets score", "pts", mint],
  hourlyMovement: ["Hourly movement", "pts", sky],
  recoveryTime: ["Recovery time score", "pts", lilac],
  stayActive: ["Stay active score", "pts", peach],
  frequency: ["Training frequency", "pts", sky],
  trainingVolume: ["Training volume score", "pts", peach],
};

const groups = {
  "Oura · Daily": core,
  "Sleep & breathing": sleep,
  "Heart & fitness": heart,
  "Movement & sessions": movement,
  "Readiness & resilience": recovery,
  "Sleep contributors": sleepContributors,
  "Activity contributors": activityContributors,
};
export type Signal = {
  [K in keyof typeof groups]: keyof (typeof groups)[K];
}[keyof typeof groups];
export const signals = Object.entries(groups).flatMap(([section, rows]) =>
  Object.entries(rows).map(([key, [name, unit, color, note]]) => ({
    id: key as Signal,
    name,
    unit,
    color,
    note,
    section,
  })),
);
export const signalKeys = signals.map((s) => s.id);
