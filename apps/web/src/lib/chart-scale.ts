const STEPS = [1, 2, 5, 10];

/** Round values for a vertical axis from 0 to at least `max`, in at most 5 steps. Counts are whole. */
export function axisTicks(max: number): number[] {
  const rough = Math.max(max, 1) / 5;
  const magnitude = 10 ** Math.max(Math.floor(Math.log10(rough)), 0);
  const step = STEPS.map((n) => n * magnitude).find((n) => n >= rough)!;
  const count = Math.max(Math.ceil(max / step), 1);
  return Array.from({ length: count + 1 }, (_, i) => i * step);
}
