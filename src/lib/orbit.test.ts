import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { CALIBRATION } from './calibration.ts';
import { applyClockLedger } from './clock-ledger.ts';
import { loadDataset } from './dataset.ts';
import { buildOrbit, nearestDot, ORBIT, orbitRadius, placeOrbitCard, placeOrbitTip, recentEvidence, type OrbitPoint } from './orbit.ts';
import type { Dataset, EventHorizonApproval, Incident } from './types.ts';

const dataset = loadDataset(
  readFileSync(new URL('../../data/Skynet Countdown Log - assessments.csv', import.meta.url), 'utf8'),
  readFileSync(new URL('../../data/Skynet Countdown Log - stories.csv', import.meta.url), 'utf8'),
);
const template = dataset.incidents[0];
const distance = (point: OrbitPoint) => Math.hypot(point.x - ORBIT.centre, point.y - ORBIT.centre);
const close = (actual: number, expected: number) => assert.ok(Math.abs(actual - expected) < 1e-9, `${actual} ≉ ${expected}`);

function approvalAfter(incident: Pick<Incident, 'id' | 'assessment'>): EventHorizonApproval {
  return {
    approvedBy: 'Test editor',
    approvedAt: '2026-11-30T12:00:00.000Z',
    effectiveAfter: { date: incident.assessment.date, incidentId: incident.id },
    rationale: 'A synthetic decision used only to exercise the entered orbit.',
    editorialUrl: 'https://example.com/event-horizon-decision',
  };
}

function withLedger(incidents: Incident[], approval: EventHorizonApproval | null): Dataset {
  const ledger = applyClockLedger(incidents.map((incident) => ({ id: incident.id, date: incident.assessment.date, score: incident.scoring.totalPoints })), approval);
  const byId = new Map(ledger.entries.map((entry) => [entry.id, entry]));
  return {
    ...dataset,
    clock: ledger.clock,
    totalPoints: ledger.totalPoints,
    remainingSeconds: ledger.remainingSeconds,
    pressure: ledger.pressure,
    lastUpdated: incidents.reduce((latest, incident) => incident.assessment.date > latest ? incident.assessment.date : latest, ''),
    incidents: incidents.map((incident) => {
      const entry = byId.get(incident.id)!;
      return {
        ...incident,
        clockPhase: entry.clockPhase,
        phaseCumulativePoints: entry.phaseCumulativePoints,
        effectivePoints: entry.effectivePoints,
        gapClosedPercent: entry.gapClosedPercent,
        cumulativePoints: entry.cumulativePoints,
        remainingSeconds: entry.remainingSeconds,
        movementSeconds: entry.movementSeconds,
      };
    }),
  };
}

function synthetic(entries: Array<{ date: string; score: number }>): Incident[] {
  return entries.map(({ date, score }, index) => ({
    ...template,
    id: `orbit-test-${index}`,
    assessment: { ...template.assessment, date },
    scoring: { ...template.scoring, totalPoints: score },
  }));
}

test('orbit radius orders symbolic time and reserves the disc for the final two minutes', () => {
  assert.equal(orbitRadius(CALIBRATION.startingSeconds), ORBIT.radius);
  close(orbitRadius(CALIBRATION.horizonSeconds), ORBIT.radius * ORBIT.horizonShare);
  assert.equal(orbitRadius(0), 0);
  close(orbitRadius(CALIBRATION.horizonSeconds, 'event-horizon'), ORBIT.radius);
  let previous = -1;
  for (let seconds = 0; seconds <= CALIBRATION.startingSeconds; seconds += 7.5) {
    const radius = orbitRadius(seconds);
    assert.ok(radius > previous, `radius must grow with time left at ${seconds}s`);
    previous = radius;
  }
});

test('the approach orbit starts at the top and keeps every incident outside the disc', () => {
  const orbit = buildOrbit(dataset);
  assert.equal(orbit.view, 'approach');
  assert.equal(orbit.entry, null);
  assert.equal(orbit.dots.length, dataset.incidents.length);
  assert.equal(orbit.originDate, '2026-04-06');
  const start = orbit.segments[0].points[0];
  close(start.x, ORBIT.centre);
  close(start.y, ORBIT.centre - ORBIT.radius);
  const end = orbit.segments.at(-1)!.points.at(-1)!;
  close(end.x, orbit.position.x);
  close(end.y, orbit.position.y);
  close(distance(orbit.position), orbit.currentRadius);
  for (const dot of orbit.dots) assert.ok(distance(dot) > orbit.horizonRadius);
  assert.ok(orbit.segments.every((segment) => segment.points.length <= ORBIT.segmentVertices + 1));
});

test('near the boundary the orbit stays outside the Event Horizon without a decision', () => {
  const boundary = withLedger(synthetic(Array.from({ length: 650 }, () => ({ date: '2026-10-01', score: 17 }))), null);
  assert.ok(boundary.remainingSeconds > CALIBRATION.horizonSeconds);
  assert.ok(boundary.remainingSeconds < CALIBRATION.horizonSeconds + 0.5);
  const orbit = buildOrbit(boundary);
  assert.ok(distance(orbit.position) > orbit.horizonRadius);
  for (const segment of orbit.segments) for (const point of segment.points) assert.ok(distance(point) > orbit.horizonRadius);
});

test('after a published decision the view falls inside the disc and draws only later incidents', () => {
  const anchorIndex = Math.floor(dataset.incidents.length / 2);
  const entered = withLedger(dataset.incidents, approvalAfter(dataset.incidents[anchorIndex]));
  const orbit = buildOrbit(entered);
  assert.equal(orbit.view, 'event-horizon');
  close(orbit.horizonRadius, ORBIT.radius);
  assert.ok(orbit.entry);
  close(distance(orbit.entry!), ORBIT.radius);
  assert.equal(orbit.dots.length, entered.incidents.length - anchorIndex - 1);
  const inside = (point: OrbitPoint) => distance(point) <= ORBIT.radius + 1e-9;
  assert.ok(orbit.dots.every(inside));
  assert.ok(orbit.segments.every((segment) => segment.points.every(inside)));
  assert.ok(inside(orbit.position));
});

test('momentum counts evidence points in the 30 days to the latest record', () => {
  const record = withLedger(synthetic([
    { date: '2026-10-01', score: 5 },
    { date: '2026-10-30', score: 4 },
    { date: '2026-10-31', score: 3 },
    { date: '2026-11-29', score: 2 },
  ]), null);
  const evidence = recentEvidence(record);
  assert.equal(evidence.days, 30);
  assert.equal(evidence.incidents, 2);
  assert.equal(evidence.points, 5);
  assert.equal(evidence.lastMovement?.date, '2026-11-29');
  close(evidence.lastMovement!.seconds, record.incidents[3].movementSeconds);
  assert.equal(evidence.lastMoveWasEntry, false);

  const unmoved = withLedger(synthetic([{ date: '2026-10-01', score: 5 }, { date: '2026-11-29', score: 0 }]), null);
  assert.equal(recentEvidence(unmoved).lastMovement?.date, '2026-10-01');
});

test('an entry with no later movement is reported as the last move', () => {
  const incidents = synthetic([{ date: '2026-10-01', score: 9 }, { date: '2026-11-02', score: 4 }]);
  const entered = withLedger(incidents, approvalAfter(incidents[1]));
  const evidence = recentEvidence(entered);
  assert.equal(evidence.lastMovement, null);
  assert.equal(evidence.lastMoveWasEntry, true);
  const orbit = buildOrbit(entered);
  assert.equal(orbit.dots.length, 0);
  close(distance(orbit.position), ORBIT.radius);
});

test('the nearest dot within reach is picked, and stacked dots keep the earlier incident', () => {
  const dots = [{ id: 'a', x: 10, y: 10 }, { id: 'b', x: 10, y: 10 }, { id: 'c', x: 30, y: 10 }];
  assert.equal(nearestDot(dots, { x: 12, y: 10 }, 5)?.id, 'a');
  assert.equal(nearestDot(dots, { x: 27, y: 12 }, 5)?.id, 'c');
  assert.equal(nearestDot(dots, { x: 20, y: 30 }, 5), undefined);
  assert.equal(nearestDot([], { x: 0, y: 0 }, 5), undefined);
});

test('the incident card sits beside its dot, outward first, and never leaves its bounds', () => {
  const bounds = { left: 0, top: 0, right: 500, bottom: 400 };
  const card = { width: 200, height: 100 };
  const centre = { x: 250, y: 200 };
  const inside = ({ x, y }: OrbitPoint) => x >= bounds.left && y >= bounds.top && x + card.width <= bounds.right && y + card.height <= bounds.bottom;

  // Outward: a dot left of centre puts the card on its left, a dot right of centre on its right.
  assert.deepEqual(placeOrbitCard({ x: 240, y: 200 }, 10, card, bounds, centre), { x: 30, y: 150 });
  assert.deepEqual(placeOrbitCard({ x: 260, y: 200 }, 10, card, bounds, centre), { x: 270, y: 150 });
  // No room outward: the card goes inward, sliding down to stay inside.
  assert.deepEqual(placeOrbitCard({ x: 100, y: 20 }, 10, card, bounds, centre), { x: 110, y: 0 });
  // Too narrow for either side: the card goes above or below, outward first, clear of the dot.
  const narrow = { left: 0, top: 0, right: 300, bottom: 400 };
  assert.deepEqual(placeOrbitCard({ x: 150, y: 100 }, 10, card, narrow, { x: 150, y: 200 }), { x: 50, y: 110 });
  assert.deepEqual(placeOrbitCard({ x: 150, y: 300 }, 10, card, narrow, { x: 150, y: 200 }), { x: 50, y: 190 });
  for (const anchor of [{ x: 5, y: 5 }, { x: 495, y: 395 }, { x: 250, y: 200 }, { x: 480, y: 20 }]) {
    assert.ok(inside(placeOrbitCard(anchor, 10, card, bounds, centre)), `card escaped its bounds at ${anchor.x},${anchor.y}`);
  }
});

test('the hover tooltip sits off the pointer away from the centre, and stays inside the viewport', () => {
  const tip = { width: 300, height: 100 };
  const viewport = { width: 1440, height: 900 };
  const centre = { x: 700, y: 450 };
  // Down and right of the centre: below right. Up and left: above left.
  assert.deepEqual(placeOrbitTip({ x: 800, y: 500 }, centre, tip, viewport, 16), { x: 816, y: 516 });
  assert.deepEqual(placeOrbitTip({ x: 600, y: 400 }, centre, tip, viewport, 16), { x: 284, y: 284 });
  // Flips when the preferred side would leave the viewport.
  assert.deepEqual(placeOrbitTip({ x: 1300, y: 850 }, centre, tip, viewport, 16), { x: 984, y: 734 });
  assert.deepEqual(placeOrbitTip({ x: 100, y: 60 }, centre, tip, viewport, 16), { x: 116, y: 76 });
  // A viewport too small for either side keeps the tooltip inside its margin.
  const phone = { width: 320, height: 200 };
  assert.deepEqual(placeOrbitTip({ x: 160, y: 100 }, { x: 150, y: 90 }, tip, phone, 16), { x: 12, y: 92 });
});
