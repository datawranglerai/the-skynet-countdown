import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { MouseEvent as ReactMouseEvent, PointerEvent as ReactPointerEvent, ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { formatSpokenTime, formatTimeParts } from '../lib/calibration';
import { buildOrbit, nearestDot, ORBIT, placeOrbitCard, placeOrbitTip, recentEvidence, type OrbitDot, type OrbitPoint } from '../lib/orbit';
import { MAX_SCORE } from '../lib/scoring';
import type { Dataset, Incident } from '../lib/types';
import { dateLabel } from './Shared';

const { size, centre, radius } = ORBIT;
// The top keeps room for the start label; below the ring only the ember's glow needs space.
const viewHeight = size - 24;
const toTop = (y: number) => `${((y / viewHeight) * 100).toFixed(3)}%`;
const labelY = centre - radius - 24;
const pointList = (points: OrbitPoint[]) => points.map(({ x, y }) => `${x.toFixed(1)},${y.toFixed(1)}`).join(' ');
// Recent evidence glows; older marks settle back towards a floor so the whole record stays visible.
const recency = (ageDays: number, days: number, floor: number, ceiling: number) =>
  (floor + (ceiling - floor) * Math.exp(-Math.max(0, ageDays) / days)).toFixed(3);
const plural = (count: number, word: string) => `${count} ${word}${count === 1 ? '' : 's'}`;
const dotRadius = (dot: OrbitDot) => (dot.moved ? 1.5 + dot.score * .19 : 1.2);

// How far from a dot a pointer still selects it, in CSS pixels. A finger needs more room than a mouse.
const REACH_PX = { mouse: 16, touch: 22 };
// Space between the pointer and the hover tooltip, and between a dot's edge and a pinned card.
const TIP_GAP_PX = 16;
const CARD_GAP_PX = 10;
const BROWSE_KEYS = new Set(['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Home', 'End', 'PageUp', 'PageDown', 'Enter', ' ']);

function movementText(seconds: number) {
  if (seconds >= 10) return `−${Math.round(seconds)}s`;
  if (seconds >= 0.1) return `−${seconds.toFixed(1)}s`;
  if (seconds >= 0.01) return `−${seconds.toFixed(2)}s`;
  return 'under 0.01s';
}

const cardMovement = (seconds: number) => (seconds > 0 ? `MOVED ${seconds < 0.01 ? '<0.01s' : movementText(seconds)}` : 'NO MOVEMENT');
const describe = (incident: Incident) =>
  `${dateLabel(incident.assessment.date, true)}: ${incident.headline}. Score ${incident.scoring.totalPoints} of ${MAX_SCORE}.`;

type Selection = { id: string; mode: 'pin' | 'keyboard' };

/**
 * Hovering scans the orbit: the nearest dot is ringed at once and a tooltip follows the pointer
 * without ever catching it, and a click opens the report. A tap, the arrow keys or a click on a spot
 * shared by several same-day incidents opens a card instead, which holds the report link and pages
 * through the incidents on that day.
 */
function OrbitExplorer({ dots, incidents }: { dots: OrbitDot[]; incidents: Incident[] }) {
  const byId = useMemo(() => new Map(incidents.map((incident) => [incident.id, incident])), [incidents]);
  const [hoverId, setHoverId] = useState<string | null>(null);
  const [selection, setSelection] = useState<Selection | null>(null);
  const [pointing, setPointing] = useState(false);
  const layerRef = useRef<HTMLDivElement>(null);
  const tipRef = useRef<HTMLDivElement>(null);
  const cardRef = useRef<HTMLDivElement>(null);
  const linkRef = useRef<HTMLAnchorElement>(null);
  const browseRef = useRef<HTMLInputElement>(null);
  const pointerType = useRef('mouse');
  const pointer = useRef<OrbitPoint | null>(null);

  const sameDayAs = (dot: OrbitDot) => {
    const date = byId.get(dot.id)?.assessment.date;
    return dots.filter((other) => byId.get(other.id)?.assessment.date === date);
  };
  const hovered = hoverId ? dots.find((dot) => dot.id === hoverId) : undefined;
  const hoveredIncident = hovered && byId.get(hovered.id);
  const hoveredDay = hovered ? sameDayAs(hovered) : [];
  const index = selection ? dots.findIndex((dot) => dot.id === selection.id) : -1;
  const dot = index >= 0 ? dots[index] : undefined;
  const incident = dot && byId.get(dot.id);
  const sameDay = dot ? sameDayAs(dot) : [];
  const dayPosition = dot ? sameDay.indexOf(dot) : -1;
  const browseIndex = index >= 0 ? index : dots.length - 1;
  const browsed = byId.get(dots[browseIndex].id);
  const ringed = hovered ?? dot;

  const dotAt = (event: ReactPointerEvent | ReactMouseEvent, reachPx: number) => {
    const box = layerRef.current?.getBoundingClientRect();
    if (!box?.width || !box.height) return undefined;
    const scale = size / box.width;
    return nearestDot(dots, { x: (event.clientX - box.left) * scale, y: (event.clientY - box.top) * (viewHeight / box.height) }, reachPx * scale);
  };
  const placeTip = useCallback(() => {
    const tip = tipRef.current;
    const layer = layerRef.current;
    if (!tip || !layer || !pointer.current) return;
    const box = layer.getBoundingClientRect();
    const position = placeOrbitTip(
      pointer.current,
      { x: box.left + box.width / 2, y: box.top + (box.height * centre) / viewHeight },
      tip.getBoundingClientRect(),
      { width: document.documentElement.clientWidth, height: document.documentElement.clientHeight },
      TIP_GAP_PX,
    );
    tip.style.transform = `translate(${Math.round(position.x)}px, ${Math.round(position.y)}px)`;
  }, []);
  // A real link click keeps navigation and analytics the same as the site's other report links.
  const openReport = (id: string, event: ReactMouseEvent) => {
    const href = `#/incidents/${id}`;
    if (event.metaKey || event.ctrlKey) {
      window.open(new URL(href, window.location.href).toString(), '_blank', 'noopener');
      return;
    }
    const link = document.createElement('a');
    link.href = href;
    link.textContent = byId.get(id)?.headline ?? '';
    layerRef.current?.append(link);
    link.click();
    link.remove();
  };

  const onPointerMove = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (event.pointerType === 'touch') return;
    pointer.current = { x: event.clientX, y: event.clientY };
    const target = dotAt(event, REACH_PX.mouse);
    setPointing(Boolean(target));
    // A pinned card holds still so the pointer can reach its links; hovering resumes when it closes.
    if (selection?.mode === 'pin') return;
    if (target && selection) setSelection(null);
    setHoverId(target?.id ?? null);
    placeTip();
  };
  const onPointerLeave = () => {
    setPointing(false);
    setHoverId(null);
  };
  const onClick = (event: ReactMouseEvent<HTMLDivElement>) => {
    const touch = pointerType.current === 'touch';
    const target = dotAt(event, touch ? REACH_PX.touch : REACH_PX.mouse);
    setHoverId(null);
    if (!target) {
      setSelection(null);
      return;
    }
    if (touch || sameDayAs(target).length > 1) {
      setSelection({ id: target.id, mode: 'pin' });
      return;
    }
    setSelection(null);
    openReport(target.id, event);
  };
  const step = (direction: number) => {
    const next = sameDay[(dayPosition + direction + sameDay.length) % sameDay.length];
    if (next && selection) setSelection({ id: next.id, mode: selection.mode });
  };

  const open = Boolean(selection || hoverId);
  useEffect(() => {
    if (!open) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      if (cardRef.current?.contains(document.activeElement)) browseRef.current?.focus();
      setSelection(null);
      setHoverId(null);
    };
    // The page moves under a still pointer when it scrolls, so the tooltip would point at the wrong dot.
    const onScroll = () => setHoverId(null);
    document.addEventListener('keydown', onKeyDown);
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => {
      document.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('scroll', onScroll);
    };
  }, [open]);
  useEffect(() => {
    if (selection?.mode !== 'pin') return;
    // A pinned card stays open until the reader clicks or taps somewhere else.
    const onPointerDown = (event: PointerEvent) => {
      const target = event.target as Node;
      if (!layerRef.current?.contains(target) && !cardRef.current?.contains(target)) setSelection(null);
    };
    document.addEventListener('pointerdown', onPointerDown);
    return () => document.removeEventListener('pointerdown', onPointerDown);
  }, [selection]);
  useLayoutEffect(() => { placeTip(); }, [hoverId, placeTip]);
  useLayoutEffect(() => {
    const card = cardRef.current;
    const layer = layerRef.current;
    if (!card || !layer || !dot) return;
    const place = () => {
      const box = layer.getBoundingClientRect();
      if (!box.width || !box.height) return;
      // The card may use the panel's full width but stays within the orbit's height, clear of the
      // reading above and the legend below.
      const panel = layer.closest('.clock-panel')?.getBoundingClientRect() ?? box;
      const scaleX = box.width / size;
      const scaleY = box.height / viewHeight;
      const cardBox = card.getBoundingClientRect();
      const position = placeOrbitCard(
        { x: dot.x * scaleX, y: dot.y * scaleY },
        dotRadius(dot) * scaleX + CARD_GAP_PX,
        { width: cardBox.width, height: cardBox.height },
        { left: panel.left - box.left, top: 0, right: panel.right - box.left, bottom: box.height },
        { x: centre * scaleX, y: centre * scaleY },
      );
      // Whole pixels keep the text crisp; rounding down keeps a card at the foot of the orbit inside it.
      card.style.transform = `translate(${Math.round(position.x)}px, ${Math.floor(position.y)}px)`;
    };
    place();
    window.addEventListener('resize', place);
    return () => window.removeEventListener('resize', place);
  }, [dot]);

  return <>
    <div ref={layerRef} className={`orbit-hit${pointing ? ' is-pointing' : ''}`} aria-hidden="true"
      onPointerDown={(event) => { pointerType.current = event.pointerType; }}
      onPointerMove={onPointerMove} onPointerLeave={onPointerLeave} onClick={onClick}>
      {ringed && <svg className="orbit-highlight" viewBox={`0 0 ${size} ${viewHeight}`} fill="none" focusable="false">
        <circle cx={ringed.x.toFixed(1)} cy={ringed.y.toFixed(1)} r={(dotRadius(ringed) + 5).toFixed(1)} />
      </svg>}
    </div>
    {hovered && hoveredIncident && createPortal(<div ref={tipRef} className="orbit-tip" aria-hidden="true">
      <strong>{hoveredIncident.headline}</strong>
      <span>{dateLabel(hoveredIncident.assessment.date, true).toUpperCase()} · SCORE {hoveredIncident.scoring.totalPoints}/{MAX_SCORE} · {cardMovement(hoveredIncident.movementSeconds)}</span>
      <span className="orbit-tip-action">{hoveredDay.length > 1
        ? `${hoveredDay.indexOf(hovered) + 1} OF ${hoveredDay.length} ON THIS DAY · CLICK TO SEE ALL`
        : 'CLICK TO READ THE REPORT'}</span>
    </div>, document.body)}
    <div className="orbit-browser" onBlur={(event) => {
      if (!event.currentTarget.contains(event.relatedTarget)) setSelection((current) => (current?.mode === 'keyboard' ? null : current));
    }}>
      <input ref={browseRef} className="orbit-browse visually-hidden" type="range" min={0} max={dots.length - 1} step={1} value={browseIndex}
        aria-label="Browse the incidents on the orbit" aria-valuetext={browsed ? describe(browsed) : undefined}
        onFocus={() => {
          setHoverId(null);
          if (!selection) setSelection({ id: dots[browseIndex].id, mode: 'keyboard' });
        }}
        onChange={(event) => {
          const next = dots[Number(event.currentTarget.value)];
          if (next) setSelection({ id: next.id, mode: 'keyboard' });
        }}
        onKeyDown={(event) => {
          // After Escape, any browsing key brings the card back; a value change then moves it on.
          if (!selection) {
            if (BROWSE_KEYS.has(event.key)) setSelection({ id: dots[browseIndex].id, mode: 'keyboard' });
            return;
          }
          if (event.key !== 'Enter') return;
          event.preventDefault();
          linkRef.current?.click();
        }} />
      {incident && <div ref={cardRef} className="orbit-card">
        <p className="orbit-card-meta">
          <time dateTime={incident.assessment.date}>{dateLabel(incident.assessment.date, true).toUpperCase()}</time>
          <span>SCORE {incident.scoring.totalPoints}/{MAX_SCORE}</span>
          <span>{cardMovement(incident.movementSeconds)}</span>
        </p>
        <a ref={linkRef} className="orbit-card-link" href={`#/incidents/${incident.id}`}>
          <strong>{incident.headline}</strong>
          <span>READ THE REPORT</span>
        </a>
        {sameDay.length > 1 && <div className="orbit-card-day">
          <button type="button" aria-label="Previous incident on this day" onClick={() => step(-1)}>‹</button>
          <span>{dayPosition + 1} OF {sameDay.length} ON THIS DAY</span>
          <button type="button" aria-label="Next incident on this day" onClick={() => step(1)}>›</button>
        </div>}
      </div>}
    </div>
  </>;
}

function legendFor(horizonActive: boolean): { icon: ReactNode; text: string }[] {
  return [
    // Short enough to stay on one line in the two-column legend down to a 1024px-wide screen.
    { icon: <><circle className="legend-ring" cx="9" cy="9" r="8" /><circle className="legend-midnight" cx="9" cy="9" r="1.6" /></>, text: 'Closer in, closer to midnight' },
    { icon: <><circle className="legend-dot" cx="5" cy="9" r="1.6" /><circle className="legend-dot" cx="12" cy="9" r="3.4" /></>, text: 'A dot per incident, sized by score' },
    { icon: <path className="legend-turn" d="M9 2a7 7 0 1 1-6.6 4.7" />, text: 'One turn is one year' },
    horizonActive
      ? { icon: <circle className="legend-rim" cx="9" cy="9" r="6" />, text: 'The red rim is the Event Horizon' }
      : { icon: <circle className="legend-disc" cx="9" cy="9" r="6" />, text: 'The disc holds the final 2 minutes' },
    { icon: <><circle className="legend-dot" cx="9" cy="9" r="2" /><circle className="legend-hover" cx="9" cy="9" r="6" /></>, text: 'Hover or tap a dot to see it' },
  ];
}

export default function Clock({ dataset }: { dataset: Dataset }) {
  const orbit = buildOrbit(dataset);
  const evidence = recentEvidence(dataset);
  const reading = formatTimeParts(dataset.remainingSeconds);
  const spoken = formatSpokenTime(dataset.remainingSeconds);
  const horizonActive = orbit.view === 'event-horizon';
  const lensRadius = Math.min(orbit.horizonRadius * 2.4, viewHeight - centre);
  const latest = dateLabel(dataset.lastUpdated, true);
  const visualLabel = [
    `${spoken} of symbolic time to midnight.`,
    `The orbit starts at 15 minutes on ${dateLabel(orbit.originDate, true)} and turns once a year; each of the ${plural(dataset.incidents.length, 'incident')} is a dot sized by its score, and the closer the orbit comes to the centre, the closer the clock is to midnight.`,
    evidence.incidents
      ? `In the 30 days to ${latest}, ${plural(evidence.incidents, 'incident')} added ${plural(evidence.points, 'evidence point')}.`
      : `No incidents were recorded in the 30 days to ${latest}.`,
    horizonActive
      ? 'The Event Horizon phase is active following a published human decision. The view shows the final two minutes inside the Event Horizon, with midnight at the centre.'
      : 'The black disc marks the Event Horizon at 2 minutes. Crossing it requires a published human decision.',
  ].join(' ');
  const trifectas = dataset.incidents.filter((incident) => incident.assessment.fullTrifecta).length;
  const record = [
    { label: 'INCIDENTS', value: String(dataset.incidents.length).padStart(2, '0') },
    { label: 'EVIDENCE POINTS', value: String(dataset.totalPoints) },
    { label: 'FULL TRIFECTAS', value: String(trifectas).padStart(2, '0'), tone: 'is-accent' },
    { label: 'LATEST INCIDENT', value: latest.toUpperCase(), tone: 'is-date' },
  ];

  // Wide screens put the orbit on the left, with the reading, record and legend in the column
  // beside it. Narrow screens stack the three parts in reading order.
  return <div className={`clock-panel${horizonActive ? ' has-entered-horizon' : ''}`}>
    <div className="clock-head">
      <div className="clock-panel-top"><span>HUMAN CONTROL MONITOR</span></div>
      {horizonActive && <div className="event-horizon-status is-active">
        <span className="event-horizon-state"><i />EVENT HORIZON PHASE</span>
        {dataset.clock.approval?.editorialUrl && <a className="event-horizon-editorial" href={dataset.clock.approval.editorialUrl}>READ THE DECISION</a>}
      </div>}
      <div className="clock-reading-main">
        <p className="visually-hidden">{spoken} to midnight</p>
        <p className="clock-digits" aria-hidden="true">
          {reading.qualifier && <><span className="clock-qualifier">{reading.qualifier}</span>{' '}</>}
          <span>{reading.minutes}</span>{' '}<span className="clock-unit">min</span>{' '}<span>{reading.seconds}</span>{' '}<span className="clock-unit">sec</span>
        </p>
        <p className="clock-destination" aria-hidden="true">TO MIDNIGHT</p>
      </div>
      <p className="clock-momentum">
        {evidence.incidents
          ? <><span><strong>+{evidence.points}</strong> evidence points</span><span>from {plural(evidence.incidents, 'incident')} in {evidence.days} days</span></>
          : <span>No incidents in the last {evidence.days} days</span>}
        {evidence.lastMoveWasEntry
          ? <span>Last move <strong>to 2 min</strong> by editorial decision</span>
          : evidence.lastMovement && <span>Last move <strong>{movementText(evidence.lastMovement.seconds)}</strong> on {dateLabel(evidence.lastMovement.date)}</span>}
      </p>
    </div>
    <div className="clock-instrument">
      <div className="clock-visual" role="img" aria-label={visualLabel}>
        <svg className="orbit-svg" viewBox={`0 0 ${size} ${viewHeight}`} fill="none" aria-hidden="true" focusable="false">
          <defs>
            <radialGradient id="orbit-lens" gradientUnits="userSpaceOnUse" cx={centre} cy={centre} r={lensRadius}>
              <stop offset="0" stopColor="var(--void)" />
              <stop offset={Math.min(1, orbit.horizonRadius / lensRadius)} stopColor="var(--void)" stopOpacity=".9" />
              <stop offset="1" stopColor="var(--void)" stopOpacity="0" />
            </radialGradient>
            <radialGradient id="orbit-ember-glow"><stop stopColor="var(--ember-soft)" stopOpacity=".6" /><stop offset="1" stopColor="var(--ember-soft)" stopOpacity="0" /></radialGradient>
            <filter id="orbit-rim-glow" x="-20%" y="-20%" width="140%" height="140%" colorInterpolationFilters="sRGB"><feGaussianBlur stdDeviation="5" /></filter>
            <clipPath id="orbit-clip"><circle cx={centre} cy={centre} r={horizonActive ? radius + 1 : radius + 28} /></clipPath>
          </defs>
          <circle cx={centre} cy={centre} r={lensRadius} fill="url(#orbit-lens)" />
          {!horizonActive && <circle className="orbit-start-ring" cx={centre} cy={centre} r={radius} />}
          <circle className="orbit-horizon" cx={centre} cy={centre} r={orbit.horizonRadius} />
          {horizonActive && <circle className="orbit-horizon-glow" cx={centre} cy={centre} r={orbit.horizonRadius} filter="url(#orbit-rim-glow)" />}
          <circle className="orbit-current-ring" cx={centre} cy={centre} r={orbit.currentRadius} />
          <g clipPath="url(#orbit-clip)">
            <g className="orbit-trail">
              {orbit.segments.map((segment, index) => <polyline key={index} points={pointList(segment.points)} strokeOpacity={recency(segment.ageDays, 75, .26, .9)} />)}
            </g>
            <g className="orbit-dots">
              {orbit.dots.map((dot) => dot.moved
                ? <circle key={dot.id} cx={dot.x.toFixed(1)} cy={dot.y.toFixed(1)} r={dotRadius(dot).toFixed(2)} fillOpacity={recency(dot.ageDays, 40, .35, 1)} />
                : <circle key={dot.id} className="is-still" cx={dot.x.toFixed(1)} cy={dot.y.toFixed(1)} r={dotRadius(dot)} />)}
            </g>
          </g>
          {horizonActive && <circle className="orbit-midnight" cx={centre} cy={centre} r="2" />}
          {orbit.entry && <path className="orbit-entry" d={`M${orbit.entry.x.toFixed(1)} ${(orbit.entry.y - 6).toFixed(1)}l6 6-6 6-6-6Z`} />}
          <g className="orbit-ember" transform={`translate(${orbit.position.x.toFixed(1)} ${orbit.position.y.toFixed(1)})`}>
            <circle r="22" fill="url(#orbit-ember-glow)" />
            <circle className="orbit-ember-ring" r="9" />
            <circle className="orbit-ember-core" r="5" />
          </g>
        </svg>
        {horizonActive
          ? <span className="orbit-label orbit-midnight-label" style={{ top: `calc(${toTop(centre)} + 18px)` }} aria-hidden="true">MIDNIGHT</span>
          : <span className="orbit-label orbit-start-label" style={{ top: toTop(labelY) }} aria-hidden="true">START · 15 MIN · {dateLabel(orbit.originDate, true).toUpperCase()}</span>}
      </div>
      {orbit.dots.length > 0 && <OrbitExplorer dots={orbit.dots} incidents={dataset.incidents} />}
      <a className="event-horizon-callout" href="#/methodology/event-horizon" style={{ top: toTop(horizonActive ? labelY : centre) }} aria-label="Event Horizon at 2 minutes to midnight: the point of no return. Read the methodology">
        {horizonActive ? 'EVENT HORIZON · 2 MIN' : 'EVENT HORIZON'}
      </a>
    </div>
    <div className="clock-details">
      <dl className="clock-record">
        {record.map(({ label, value, tone }) => <div key={label}>
          <dt>{label}</dt>
          <dd className={tone}>{tone === 'is-date' ? <time dateTime={dataset.lastUpdated}>{value}</time> : value}</dd>
        </div>)}
      </dl>
      <div className="clock-panel-bottom">
        <ul className="orbit-legend">
          {legendFor(horizonActive).map(({ icon, text }) => <li key={text}>
            <svg width="18" height="18" viewBox="0 0 18 18" fill="none" aria-hidden="true" focusable="false">{icon}</svg>{text}
          </li>)}
        </ul>
        <a href="#/methodology">SHOW THE WORKING</a>
      </div>
    </div>
  </div>;
}
