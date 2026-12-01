import { CALIBRATION } from './calibration.ts';
import type { Dataset } from './types.ts';

/**
 * Geometry for the homepage Decaying Orbit, in SVG user units on a square of `size`.
 *
 * Distance from the centre orders symbolic time. The approach (15:00 to 02:00) spans the band
 * between the start ring and the Event Horizon disc; the final two minutes sit inside the disc,
 * which fills the frame once a published decision has entered the Event Horizon phase.
 * Angle is calendar time: one clockwise turn a year, starting at the top.
 */
export const ORBIT = Object.freeze({
  size: 600,
  centre: 300,
  radius: 250,
  /** Share of the start-ring radius given to the Event Horizon disc in the approach view. */
  horizonShare: 0.3,
  daysPerTurn: 365.25,
  /** Spacing of the interpolated points that draw the constant-radius arcs between incidents. */
  arcStepDays: 3,
  /** Vertices per drawn trail segment; each segment fades by the age of its newest point. */
  segmentVertices: 24,
});

export type OrbitView = 'approach' | 'event-horizon';

export interface OrbitPoint {
  x: number;
  y: number;
}

export interface OrbitSegment {
  points: OrbitPoint[];
  ageDays: number;
}

export interface OrbitDot extends OrbitPoint {
  id: string;
  score: number;
  ageDays: number;
  moved: boolean;
}

export interface OrbitModel {
  view: OrbitView;
  /** The day before the first incident, where the trail starts at 15:00. */
  originDate: string;
  horizonRadius: number;
  currentRadius: number;
  position: OrbitPoint;
  segments: OrbitSegment[];
  dots: OrbitDot[];
  /** Where the published decision placed the clock on the Event Horizon rim, in the entered view. */
  entry: OrbitPoint | null;
}

export interface RecentEvidence {
  days: number;
  points: number;
  incidents: number;
  lastMovement: { date: string; seconds: number } | null;
  /** True after entry while no eligible incident has moved the clock since the editorial adjustment. */
  lastMoveWasEntry: boolean;
}

type OrbitDataset = Pick<Dataset, 'incidents' | 'clock' | 'remainingSeconds' | 'lastUpdated'>;

const DAY_MS = 86_400_000;
const dateTime = (date: string) => Date.parse(`${date}T00:00:00Z`);

export function orbitRadius(seconds: number, view: OrbitView = 'approach'): number {
  const { startingSeconds, horizonSeconds } = CALIBRATION;
  const horizonRadius = ORBIT.radius * ORBIT.horizonShare;
  const clamped = Math.min(startingSeconds, Math.max(0, seconds));
  const approachRadius = clamped >= horizonSeconds
    ? horizonRadius + ((ORBIT.radius - horizonRadius) * (clamped - horizonSeconds)) / (startingSeconds - horizonSeconds)
    : (horizonRadius * clamped) / horizonSeconds;
  return view === 'event-horizon' ? approachRadius / ORBIT.horizonShare : approachRadius;
}

export function orbitAngle(day: number): number {
  return -Math.PI / 2 + (2 * Math.PI * day) / ORBIT.daysPerTurn;
}

export function orbitPoint(day: number, seconds: number, view: OrbitView = 'approach'): OrbitPoint {
  const radius = orbitRadius(seconds, view);
  const angle = orbitAngle(day);
  return { x: ORBIT.centre + radius * Math.cos(angle), y: ORBIT.centre + radius * Math.sin(angle) };
}

function entryIndexOf(dataset: OrbitDataset): number {
  const transition = dataset.clock.transition;
  return transition ? dataset.incidents.findIndex((incident) => incident.id === transition.afterIncidentId) : -1;
}

export function buildOrbit(dataset: OrbitDataset): OrbitModel {
  const view: OrbitView = dataset.clock.phase === 'event-horizon' ? 'event-horizon' : 'approach';
  const { incidents } = dataset;
  const origin = (incidents.length ? dateTime(incidents[0].assessment.date) : dateTime(dataset.lastUpdated)) - DAY_MS;
  const dayOf = (date: string) => (dateTime(date) - origin) / DAY_MS;
  const lastIncidentDay = incidents.length ? dayOf(incidents[incidents.length - 1].assessment.date) : 0;
  const now = Math.max(lastIncidentDay, dayOf(dataset.lastUpdated));
  const entryIndex = entryIndexOf(dataset);
  const point = (day: number, seconds: number) => orbitPoint(day, seconds, view);

  // The trail holds a constant radius between incidents, because time alone never moves the
  // clock, and steps inward at each incident that moves it.
  type Vertex = { day: number; point: OrbitPoint };
  const lines: Vertex[][] = [];
  let line: Vertex[] = [];
  let lastDay = 0;
  let lastSeconds: number = CALIBRATION.startingSeconds;
  let entry: OrbitPoint | null = null;
  const add = (day: number, seconds: number) => { line.push({ day, point: point(day, seconds) }); };
  const coastTo = (day: number) => {
    const steps = Math.max(1, Math.ceil((day - lastDay) / ORBIT.arcStepDays));
    for (let step = 1; step <= steps; step += 1) add(lastDay + ((day - lastDay) * step) / steps, lastSeconds);
    lastDay = day;
  };

  add(0, lastSeconds);
  for (const [index, incident] of incidents.entries()) {
    const day = dayOf(incident.assessment.date);
    if (day > lastDay) coastTo(day);
    lastSeconds = incident.remainingSeconds;
    add(day, lastSeconds);
    if (index === entryIndex) {
      // Entry is an editorial adjustment, not incident movement, so the trail restarts on the rim.
      lines.push(line);
      line = [];
      lastSeconds = CALIBRATION.horizonSeconds;
      entry = point(day, lastSeconds);
      add(day, lastSeconds);
    }
  }
  if (now > lastDay) coastTo(now);
  lines.push(line);

  const showsEntryOnly = view === 'event-horizon' && entryIndex >= 0;
  const segments = (showsEntryOnly ? lines.slice(1) : lines).flatMap((vertices) => {
    const chunks: OrbitSegment[] = [];
    for (let start = 0; start < vertices.length - 1; start += ORBIT.segmentVertices) {
      const chunk = vertices.slice(start, start + ORBIT.segmentVertices + 1);
      chunks.push({ points: chunk.map((vertex) => vertex.point), ageDays: now - chunk[chunk.length - 1].day });
    }
    return chunks;
  });
  const dots = incidents.flatMap((incident, index): OrbitDot[] => {
    if (showsEntryOnly && index <= entryIndex) return [];
    const day = dayOf(incident.assessment.date);
    return [{
      id: incident.id,
      ...point(day, incident.remainingSeconds),
      score: incident.scoring.totalPoints,
      ageDays: now - day,
      moved: incident.movementSeconds > 0,
    }];
  });

  return {
    view,
    originDate: new Date(origin).toISOString().slice(0, 10),
    horizonRadius: orbitRadius(CALIBRATION.horizonSeconds, view),
    currentRadius: orbitRadius(dataset.remainingSeconds, view),
    position: point(now, dataset.remainingSeconds),
    segments,
    dots,
    entry: view === 'event-horizon' ? entry : null,
  };
}

/** The dot nearest a point when one lies within `reach`, all in SVG user units. Ties keep the earlier dot. */
export function nearestDot<T extends OrbitPoint>(dots: readonly T[], point: OrbitPoint, reach: number): T | undefined {
  let nearest: T | undefined;
  let nearestDistance = Infinity;
  for (const dot of dots) {
    const distance = Math.hypot(dot.x - point.x, dot.y - point.y);
    if (distance < nearestDistance) {
      nearest = dot;
      nearestDistance = distance;
    }
  }
  return nearestDistance <= reach ? nearest : undefined;
}

export interface CardBounds {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

const clamp = (value: number, min: number, max: number) => Math.max(min, Math.min(value, max));

/**
 * Top-left corner for an incident card beside a dot, in the card's own pixel space. The card goes
 * outward from the orbit's centre when it fits, then inward, then outward or inward vertically,
 * sliding along that side to stay inside `bounds`. `clearance` keeps it off the dot.
 */
export function placeOrbitCard(anchor: OrbitPoint, clearance: number, card: { width: number; height: number }, bounds: CardBounds, centre: OrbitPoint): OrbitPoint {
  const right = anchor.x + clearance;
  const left = anchor.x - clearance - card.width;
  const sideY = clamp(anchor.y - card.height / 2, bounds.top, bounds.bottom - card.height);
  for (const x of anchor.x >= centre.x ? [right, left] : [left, right]) {
    if (x >= bounds.left && x + card.width <= bounds.right) return { x, y: sideY };
  }
  const below = anchor.y + clearance;
  const above = anchor.y - clearance - card.height;
  const stackX = clamp(anchor.x - card.width / 2, bounds.left, bounds.right - card.width);
  const vertical = anchor.y >= centre.y ? [below, above] : [above, below];
  for (const y of vertical) {
    if (y >= bounds.top && y + card.height <= bounds.bottom) return { x: stackX, y };
  }
  return { x: stackX, y: clamp(vertical[0], bounds.top, bounds.bottom - card.height) };
}

/**
 * Top-left corner for the hover tooltip, in viewport pixels. It sits diagonally off the pointer on the
 * side away from the orbit's centre, over open space rather than the trail being traced, and flips
 * or slides to stay `margin` inside the viewport.
 */
export function placeOrbitTip(pointer: OrbitPoint, centre: OrbitPoint, tip: { width: number; height: number }, viewport: { width: number; height: number }, gap: number, margin = 8): OrbitPoint {
  const xs = pointer.x >= centre.x ? [pointer.x + gap, pointer.x - gap - tip.width] : [pointer.x - gap - tip.width, pointer.x + gap];
  const ys = pointer.y >= centre.y ? [pointer.y + gap, pointer.y - gap - tip.height] : [pointer.y - gap - tip.height, pointer.y + gap];
  const x = xs.find((value) => value >= margin && value + tip.width <= viewport.width - margin);
  const y = ys.find((value) => value >= margin && value + tip.height <= viewport.height - margin);
  return {
    x: x ?? clamp(xs[0], margin, viewport.width - margin - tip.width),
    y: y ?? clamp(ys[0], margin, viewport.height - margin - tip.height),
  };
}

/** Momentum told as evidence: points and incidents in the window ending at the latest record. */
export function recentEvidence(dataset: OrbitDataset, days = 30): RecentEvidence {
  const end = dateTime(dataset.lastUpdated);
  const start = end - days * DAY_MS;
  let points = 0;
  let count = 0;
  for (const incident of dataset.incidents) {
    const time = dateTime(incident.assessment.date);
    if (time > start && time <= end) {
      points += incident.scoring.totalPoints;
      count += 1;
    }
  }
  const entryIndex = entryIndexOf(dataset);
  const entered = dataset.clock.phase === 'event-horizon';
  const eligible = entered && entryIndex >= 0 ? dataset.incidents.slice(entryIndex + 1) : dataset.incidents;
  const lastMoved = [...eligible].reverse().find((incident) => incident.movementSeconds > 0);
  return {
    days,
    points,
    incidents: count,
    lastMovement: lastMoved ? { date: lastMoved.assessment.date, seconds: lastMoved.movementSeconds } : null,
    lastMoveWasEntry: entered && !lastMoved,
  };
}
