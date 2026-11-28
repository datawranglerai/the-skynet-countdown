import { useCallback, useEffect, useRef, useState } from 'react';
import { fetchDataset } from './data';
import { trackPageView } from './analytics';
import type { Dataset } from './lib/types';
import { Arrow, FRAMEWORK_REPOSITORY_URL, Logo, SupportLink } from './components/Shared';
import Soundtrack, { SoundtrackCredit } from './components/Soundtrack';
import Home from './pages/Home';
import Archive from './pages/Archive';
import Incident from './pages/Incident';
import Methodology from './pages/Methodology';
import Manifesto from './pages/Manifesto';
import About from './pages/About';

function readRoute() { return window.location.hash.slice(1) || '/'; }
function isMethodologyRoute(route: string) { return route === '/methodology' || route === '/methodology/event-horizon'; }
const EMPTY_DATASET_ERROR = 'The live dataset contains no incidents.';

export default function App() {
  const [route, setRoute] = useState(readRoute);
  const [dataset, setDataset] = useState<Dataset>();
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [loadError, setLoadError] = useState<string>();
  const main = useRef<HTMLElement>(null);
  const datasetRef = useRef<Dataset | undefined>(undefined);
  const inFlight = useRef<Promise<void> | null>(null);
  const requestController = useRef<AbortController | null>(null);

  const refreshDataset = useCallback(() => {
    if (inFlight.current) return inFlight.current;
    const hasDataset = Boolean(datasetRef.current);
    if (hasDataset) setRefreshing(true);
    else setLoading(true);
    const activeController = new AbortController();
    requestController.current = activeController;
    const request = fetchDataset(activeController.signal)
      .then((nextDataset) => {
        if (!nextDataset.incidents.length) throw new Error(EMPTY_DATASET_ERROR);
        datasetRef.current = nextDataset;
        setDataset(nextDataset);
        setLoadError(undefined);
      })
      .catch((error: unknown) => {
        if (error instanceof DOMException && error.name === 'AbortError') return;
        setLoadError(error instanceof Error ? error.message : 'The dataset could not be loaded.');
      })
      .finally(() => {
        if (inFlight.current !== request) return;
        setLoading(false);
        setRefreshing(false);
        inFlight.current = null;
        requestController.current = null;
      });
    inFlight.current = request;
    return request;
  }, []);

  useEffect(() => {
    const onHashChange = () => { setRoute(readRoute()); };
    window.addEventListener('hashchange', onHashChange);
    return () => window.removeEventListener('hashchange', onHashChange);
  }, []);

  const isStaticPage = route === '/manifesto' || route === '/about';
  const pageReady = isStaticPage || Boolean(dataset);
  useEffect(() => {
    if (route === '/methodology/event-horizon' && pageReady) {
      window.requestAnimationFrame(() => {
        const target = document.getElementById('event-horizon');
        target?.scrollIntoView({ block: 'start' });
        target?.focus({ preventScroll: true });
      });
      return;
    }
    window.scrollTo({ top: 0 });
    main.current?.focus({ preventScroll: true });
  }, [route, pageReady]);

  useEffect(() => {
    void refreshDataset();
    const refreshWhenVisible = () => {
      if (document.visibilityState === 'visible') void refreshDataset();
    };
    const interval = window.setInterval(refreshWhenVisible, 60_000);
    window.addEventListener('focus', refreshWhenVisible);
    document.addEventListener('visibilitychange', refreshWhenVisible);
    return () => {
      window.clearInterval(interval);
      window.removeEventListener('focus', refreshWhenVisible);
      document.removeEventListener('visibilitychange', refreshWhenVisible);
      requestController.current?.abort();
      requestController.current = null;
      inFlight.current = null;
    };
  }, [refreshDataset]);

  const incidentRoute = route.startsWith('/incidents/') ? route.slice('/incidents/'.length) : undefined;
  const incident = incidentRoute
    ? dataset?.incidents.find((item) => item.id === incidentRoute || item.routeAliases?.includes(incidentRoute))
    : undefined;
  useEffect(() => {
    if (!incident || incidentRoute === incident.id) return;
    const canonicalRoute = `/incidents/${incident.id}`;
    window.history.replaceState(null, '', `#${canonicalRoute}`);
    window.dispatchEvent(new HashChangeEvent('hashchange'));
  }, [incident, incidentRoute]);
  useEffect(() => {
    const title = incident?.headline
      ?? (route === '/about' ? 'About'
        : route === '/manifesto' ? 'The Manifesto'
        : isMethodologyRoute(route) ? 'The Methodology'
        : route === '/incidents' ? 'The Incident Archive'
        : 'The future is not set.');
    document.title = `${title} | The Skynet Countdown`.replaceAll('—', '|');
  }, [route, incident]);
  useEffect(() => {
    // Resolve direct report links and aliases before counting them. Refreshing data
    // or scrolling to the Event Horizon section does not create another pageview.
    if (incidentRoute && !dataset && loading) return;
    if (incident && incidentRoute !== incident.id) return;
    const pageRoute = incident ? `/incidents/${incident.id}`
      : isMethodologyRoute(route) ? '/methodology'
      : route === '/' || route === '/incidents' || isStaticPage ? route
      : '/not-found';
    trackPageView(pageRoute, document.title);
  }, [route, isStaticPage, incidentRoute, incident, dataset, loading]);
  let page;
  if (route === '/manifesto') page = <Manifesto />;
  else if (route === '/about') page = <About />;
  else if (!dataset && loading) page = <section className="container empty-state data-state" aria-live="polite"><h1>Loading incidents.</h1><p>The clock will appear when the records have loaded.</p><span className="data-state-pulse" aria-hidden="true" /></section>;
  else if (!dataset && loadError === EMPTY_DATASET_ERROR) page = <section className="container empty-state data-state" role="status"><h1>No incidents recorded yet.</h1><p>The clock will appear when the first reviewed event is available.</p><button className="button button-primary" type="button" onClick={() => void refreshDataset()}>Check again</button></section>;
  else if (!dataset) page = <section className="container empty-state data-state" role="alert"><h1>Couldn’t load the incident record.</h1><p>Try again to load the records and show the clock.</p><button className="button button-primary" type="button" onClick={() => void refreshDataset()}>Try again</button></section>;
  else if (dataset.diagnostics.length) page = <section className="container empty-state"><h1>The records need checking.</h1><p>The database contains unresolved records. The clock is withheld until the data passes validation.</p><details><summary>Review {dataset.diagnostics.length} source import issue{dataset.diagnostics.length === 1 ? '' : 's'}</summary><ul>{dataset.diagnostics.map((diagnostic, index) => <li key={index}>{diagnostic}</li>)}</ul></details></section>;
  else if (route === '/') page = <Home dataset={dataset} />;
  else if (route === '/incidents') page = <Archive dataset={dataset} />;
  else if (incident) page = <Incident incident={incident} />;
  else if (isMethodologyRoute(route)) page = <Methodology dataset={dataset} />;
  else page = <section className="container empty-state"><h1>Report not found.</h1><p>This link may be out of date. You can look for the report in the archive.</p><a className="button button-primary" href="#/incidents">Return to the archive</a></section>;
  return <>
    <a className="skip-link" href="#main-content" onClick={(event) => { event.preventDefault(); main.current?.focus(); }}>Skip to content</a>
    <header className="site-header" data-analytics-area="header"><div className="container header-inner"><Logo /><nav aria-label="Main navigation"><a href="#/" aria-current={route === '/' ? 'page' : undefined}>The clock</a><a href="#/incidents" aria-current={route.startsWith('/incidents') ? 'page' : undefined}>Incident archive</a><a href="#/methodology" aria-current={isMethodologyRoute(route) ? 'page' : undefined}>Methodology</a><a href="#/manifesto" aria-current={route === '/manifesto' ? 'page' : undefined}>Manifesto</a></nav><Soundtrack /></div></header>
    <main data-analytics-area="clock" id="main-content" ref={main} tabIndex={-1}>
      {!isStaticPage && dataset && loadError && <aside className="data-stale-notice" role="alert"><div><strong>Live update unavailable.</strong><span>Showing the last successfully loaded record{dataset.dataUpdatedAt ? `, current to ${new Date(dataset.dataUpdatedAt).toLocaleString('en-GB')}` : ''}.</span></div><button type="button" onClick={() => void refreshDataset()} disabled={refreshing}>{refreshing ? 'Retrying…' : 'Retry now'}</button></aside>}
      {page}
    </main>
    <footer className="site-footer" data-analytics-area="footer">
      <div className="container footer-main">
        <div><Logo /><p>A practitioner’s record of AI incidents<br />and human oversight.</p><SupportLink /></div>
        <div className="footer-links">
          <a href="#/incidents">The evidence</a>
          <a href="#/methodology">The methodology</a>
          <a href="#/manifesto">The manifesto</a>
          <a href="#/about" aria-current={route === '/about' ? 'page' : undefined}>About</a>
          <a href={FRAMEWORK_REPOSITORY_URL} target="_blank" rel="noopener noreferrer" aria-label="Framework on GitHub (opens in a new tab)">Framework on GitHub <Arrow diagonal /></a>
          <span>BUILT BY HUMANS. SO FAR.</span>
        </div>
      </div>
      <SoundtrackCredit />
      <div className="container footer-bottom"><span>© 2026 THE SKYNET COUNTDOWN</span><span>THE CLOCK SHOWS OUR JUDGEMENT. IT DOESN’T ESTIMATE ODDS OR PREDICT EVENTS.</span><span>NO AFFILIATION WITH THE ROBOT APOCALYPSE.</span></div>
    </footer>
  </>;
}
