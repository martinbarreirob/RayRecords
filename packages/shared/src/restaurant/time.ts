import type { RestaurantService, RestaurantSettings } from '../schemas/restaurant';

/**
 * Times of a service as minutes since midnight. A service never crosses midnight, but a reservation
 * near its end may last past it: those minutes just go above 1440.
 */

export function toMinutes(time: string): number {
  const [h, m] = time.split(':').map(Number) as [number, number];
  return h * 60 + m;
}

/** `HH:mm` of a number of minutes (wrapping past midnight). */
export function fromMinutes(minutes: number): string {
  const m = ((Math.round(minutes) % 1440) + 1440) % 1440;
  return `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
}

/** Whether a time is a valid `HH:mm`. */
export function isTime(value: string): boolean {
  return /^([01]\d|2[0-3]):[0-5]\d$/.test(value);
}

/** The service a reservation at `time` belongs to: the one it can start in (start to last seating). */
export function serviceAt(
  services: readonly RestaurantService[],
  time: string,
): RestaurantService | undefined {
  const t = toMinutes(time);
  return services.find((s) => t >= toMinutes(s.start) && t <= toMinutes(s.lastSeating));
}

/**
 * The service closest to `time`, for a reservation forced outside every service: the one whose
 * window (start to end) contains it, else the nearest by minutes.
 */
export function nearestService(
  services: readonly RestaurantService[],
  time: string,
): RestaurantService | undefined {
  const t = toMinutes(time);
  let best: RestaurantService | undefined;
  let bestDistance = Infinity;
  for (const s of services) {
    const start = toMinutes(s.start);
    const end = toMinutes(s.end);
    const distance = t < start ? start - t : t > end ? t - end : 0;
    if (distance < bestDistance) {
      best = s;
      bestDistance = distance;
    }
  }
  return best;
}

/** How long a party keeps its table: the first turn rule (by `maxParty`) that covers its size. */
export function turnMinutesFor(
  settings: Pick<RestaurantSettings, 'turnMinutes'>,
  partySize: number,
): number {
  const rules = [...settings.turnMinutes].sort((a, b) => a.maxParty - b.maxParty);
  return (rules.find((r) => partySize <= r.maxParty) ?? rules[rules.length - 1])?.minutes ?? 120;
}

/** The start times a service offers, every `slotMinutes` from its start to its last seating. */
export function serviceSlots(service: RestaurantService): string[] {
  const slots: string[] = [];
  for (
    let t = toMinutes(service.start);
    t <= toMinutes(service.lastSeating);
    t += service.slotMinutes
  ) {
    slots.push(fromMinutes(t));
  }
  return slots;
}

export interface SettingsProblem {
  path: string;
  message: string;
}

/**
 * What is wrong with the services of the settings: each needs start ≤ last seating ≤ end, ids must
 * be unique and no two services may overlap (a time would belong to both).
 */
export function servicesProblems(services: readonly RestaurantService[]): SettingsProblem[] {
  const problems: SettingsProblem[] = [];
  const ids = new Set<string>();
  services.forEach((s, i) => {
    if (ids.has(s.id)) problems.push({ path: `services.${i}.id`, message: 'Servicio repetido' });
    ids.add(s.id);
    const start = toMinutes(s.start);
    const end = toMinutes(s.end);
    const last = toMinutes(s.lastSeating);
    if (end <= start) {
      problems.push({ path: `services.${i}.end`, message: 'El fin debe ser posterior al inicio' });
    }
    if (last < start || last > end) {
      problems.push({
        path: `services.${i}.lastSeating`,
        message: 'La última entrada debe estar entre el inicio y el fin',
      });
    }
  });
  const sorted = services
    .map((s, i) => ({ s, i }))
    .sort((a, b) => toMinutes(a.s.start) - toMinutes(b.s.start));
  for (let k = 1; k < sorted.length; k++) {
    const prev = sorted[k - 1]!;
    const cur = sorted[k]!;
    if (toMinutes(cur.s.start) < toMinutes(prev.s.end)) {
      problems.push({
        path: `services.${cur.i}.start`,
        message: `Se solapa con ${prev.s.name}`,
      });
    }
  }
  return problems;
}
