import type { Morning } from "./brief-pattern";
import type { DiscoveryId } from "./discoveries";

export type Fact = {
  discovery?: { id: DiscoveryId; summary: string };
  oura?: boolean;
  metric: string;
  label: string;
  detail: string;
  paired?: boolean;
  /** No exact match exists in the daily chart picker. */
  standalone?: boolean;
  period?: "30" | "90" | "365" | "all";
  through?: string;
  // Only overlay measurements recorded against the same calendar date.
  overlay?: string;
  // A delayed factor is part of the evidence but cannot be overlaid on
  // the outcome's calendar date.
  factor?: string;
  // These numbers are for the evidence display. Only the labelled
  // observation is sent to the writer. Never save raw series in a brief.
  reading?: {
    value: number;
    avg?: number;
    n: number;
    unit: string;
    method?: string;
  };
  comparison?: Comparison;
  morning?: Morning;
};
export type Comparison = {
  left: { label: string; avg: number; n: number };
  right: { label: string; avg: number; n: number };
  unit: string;
  note?: string;
  support: "repeated" | "mixed" | "limited" | "even";
};
