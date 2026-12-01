import type { ClockPhase } from './types.ts';

export const CALIBRATION = Object.freeze({
  version: '1.0' as const,
  effectiveDate: '2026-10-11' as const,
  halfwayPoints: 1_000,
  startingSeconds: 900,
  horizonSeconds: 120,
  eventHorizonHalfwayPoints: 250,
  eventHorizonMinimumScore: 10,
});

function requireNonNegativeFinite(value: number, label: string): void {
  if (!Number.isFinite(value) || value < 0) {
    throw new RangeError(`${label} must be a non-negative finite number`);
  }
}

function requirePhase(phase: ClockPhase): void {
  if (phase !== 'approach' && phase !== 'event-horizon') {
    throw new RangeError(`Unknown clock phase: ${String(phase)}`);
  }
}

function phaseHalfwayPoints(phase: ClockPhase): number {
  return phase === 'approach' ? CALIBRATION.halfwayPoints : CALIBRATION.eventHorizonHalfwayPoints;
}

function phaseEventPoints(points: number, phase: ClockPhase): number {
  return phase === 'event-horizon' && points < CALIBRATION.eventHorizonMinimumScore ? 0 : points;
}

function globalPressure(remainingSeconds: number): number {
  return 100 * (CALIBRATION.startingSeconds - remainingSeconds) / CALIBRATION.startingSeconds;
}

export function calculateClock(
  points: number,
  phase: ClockPhase = 'approach',
): { remainingSeconds: number; pressure: number } {
  requireNonNegativeFinite(points, 'Points');
  requirePhase(phase);
  const exponent = (-Math.LN2 * points) / phaseHalfwayPoints(phase);
  if (phase === 'event-horizon') {
    const remainingSeconds = Math.max(Number.MIN_VALUE, CALIBRATION.horizonSeconds * Math.exp(exponent));
    return { remainingSeconds, pressure: globalPressure(remainingSeconds) };
  }
  const approachWindow = CALIBRATION.startingSeconds - CALIBRATION.horizonSeconds;
  const remainingSeconds = Math.max(
    CALIBRATION.horizonSeconds + Number.EPSILON * CALIBRATION.horizonSeconds,
    CALIBRATION.horizonSeconds + approachWindow * Math.exp(exponent),
  );
  return { remainingSeconds, pressure: globalPressure(remainingSeconds) };
}

export function calculateGapClosedPercent(points: number, phase: ClockPhase = 'approach'): number {
  requireNonNegativeFinite(points, 'Points');
  requirePhase(phase);
  const eligiblePoints = phaseEventPoints(points, phase);
  if (eligiblePoints === 0) return 0;
  return 100 * -Math.expm1((-Math.LN2 * eligiblePoints) / phaseHalfwayPoints(phase));
}

export function calculateMovementSeconds(
  priorPoints: number,
  eventPoints: number,
  phase: ClockPhase = 'approach',
): number {
  requireNonNegativeFinite(priorPoints, 'Prior points');
  requireNonNegativeFinite(eventPoints, 'Event points');
  requirePhase(phase);
  const eligiblePoints = phaseEventPoints(eventPoints, phase);
  if (eligiblePoints === 0) return 0;
  const gapFraction = calculateGapClosedPercent(eligiblePoints, phase) / 100;
  const priorRemaining = calculateClock(priorPoints, phase).remainingSeconds;
  const activeWindow = phase === 'approach' ? priorRemaining - CALIBRATION.horizonSeconds : priorRemaining;
  const representedMovement = activeWindow * gapFraction;
  return representedMovement > 0 ? representedMovement : Number.MIN_VALUE;
}

function requirePercent(value: number, label: string): void {
  if (!Number.isFinite(value) || value < 0 || value > 100) {
    throw new RangeError(`${label} must be a finite number between 0 and 100`);
  }
}

export function formatGapClosedPercent(percent: number): string {
  requirePercent(percent, 'Gap closed percent');
  return percent === 0 ? '0%' : `${percent.toFixed(2)}%`;
}

export function formatPressure(pressure: number): string {
  requirePercent(pressure, 'Pressure');
  return pressure >= 99.95 ? '<100' : pressure.toFixed(1);
}

export interface TimeParts {
  /** '>' just above the Event Horizon before approval, '<' below one second, otherwise empty. */
  qualifier: '' | '>' | '<';
  minutes: string;
  seconds: string;
}

const pad = (value: number) => String(value).padStart(2, '0');

/** Splits symbolic time for display. Near-boundary values never round onto 02:00 or 00:00. */
export function formatTimeParts(seconds: number): TimeParts {
  requireNonNegativeFinite(seconds, 'Seconds');
  if (seconds < 1) return { qualifier: '<', minutes: '00', seconds: '01' };
  if (seconds > CALIBRATION.horizonSeconds && seconds < CALIBRATION.horizonSeconds + 0.5) {
    return { qualifier: '>', minutes: pad(Math.floor(CALIBRATION.horizonSeconds / 60)), seconds: pad(CALIBRATION.horizonSeconds % 60) };
  }
  const rounded = Math.round(seconds);
  return { qualifier: '', minutes: pad(Math.floor(rounded / 60)), seconds: pad(rounded % 60) };
}

export function formatTime(seconds: number): string {
  const parts = formatTimeParts(seconds);
  return `${parts.qualifier}${parts.minutes}:${parts.seconds}`;
}

/** The homepage reading uses units rather than a colon so it cannot be mistaken for a time of day. */
export function formatReading(seconds: number): string {
  const parts = formatTimeParts(seconds);
  return `${parts.qualifier ? `${parts.qualifier} ` : ''}${parts.minutes} min ${parts.seconds} sec`;
}

/** Symbolic time for screen readers, e.g. "11 minutes 9 seconds" or "just over 2 minutes". */
export function formatSpokenTime(seconds: number): string {
  const parts = formatTimeParts(seconds);
  if (parts.qualifier === '<') return 'under 1 second';
  const minutes = Number(parts.minutes);
  const remainder = Number(parts.seconds);
  const words = [
    minutes ? `${minutes} minute${minutes === 1 ? '' : 's'}` : '',
    remainder || !minutes ? `${remainder} second${remainder === 1 ? '' : 's'}` : '',
  ].filter(Boolean).join(' ');
  return parts.qualifier === '>' ? `just over ${words}` : words;
}
