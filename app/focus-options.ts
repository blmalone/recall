import { Grid2X2, ListOrdered, Timer } from "lucide-react";

export const tasks = {
  matching: {
    name: "Symbol matching",
    metric: "matches",
    action: "Try matching",
    duration: "90 sec",
    icon: Grid2X2,
    hint: "Match symbols to numbers",
    description:
      "Tap or type the number that matches each symbol. Errors count.",
    start: "Start matching",
  },
  memory: {
    name: "Working memory",
    metric: "digitSpan",
    action: "Test memory",
    duration: "~90 sec",
    icon: ListOrdered,
    hint: "Recall digits in reverse",
    description: "Watch one digit at a time. Enter them in reverse.",
    start: "Start memory",
  },
  reaction: {
    name: "Reaction time",
    metric: "reaction",
    action: "Test reactions",
    duration: "3 min",
    icon: Timer,
    hint: "Respond to a visual cue",
    description:
      "Tap the box or press Space as soon as the circle fills. Repeat for each cue.",
    start: "Start reaction",
  },
};
