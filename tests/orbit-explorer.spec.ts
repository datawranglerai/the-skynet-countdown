import { expect, test, type Locator, type Page } from '@playwright/test';
import { makeApiDatasetFixture } from './fixtures/api-dataset';

const fixture = makeApiDatasetFixture();
const latest = fixture.incidents.at(-1)!;
const reportUrl = (id: string) => new RegExp(`#/incidents/${id}$`);
const escapeRegExp = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const dates = fixture.incidents.map((incident) => incident.assessment.date);
const onlyOnItsDay = (index: number) => dates.filter((date) => date === dates[index]).length === 1;

test.beforeEach(async ({ page }) => {
  await page.route('https://api.skynetcountdown.org/dataset', (route) => route.fulfill({ json: fixture, headers: { 'access-control-allow-origin': '*' } }));
});

async function centreOf(dot: Locator) {
  await dot.scrollIntoViewIfNeeded();
  const box = await dot.boundingBox();
  if (!box) throw new Error('The orbit dot is not rendered');
  return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
}

/** A pinned card must stay on screen, inside the orbit's height and clear of the legend, without page overflow. */
function cardPlacement(page: Page) {
  return page.evaluate(() => {
    const card = document.querySelector('.orbit-card')!.getBoundingClientRect();
    const orbit = document.querySelector('.clock-instrument')!.getBoundingClientRect();
    return {
      onScreen: card.left >= 0 && card.right <= innerWidth,
      withinOrbit: card.top >= orbit.top - 0.5 && card.bottom <= orbit.bottom + 0.5,
      noOverflow: document.documentElement.scrollWidth <= innerWidth,
    };
  });
}

test('the legend explains the orbit and invites the reader to explore it', async ({ page }) => {
  await page.goto('/');
  await expect(page.locator('.orbit-legend li')).toHaveText([
    'Closer in, closer to midnight',
    'A dot per incident, sized by score',
    'One turn is one year',
    'The disc holds the final 2 minutes',
    'Hover or tap a dot to see it',
  ]);
  await expect(page.locator('.clock-panel-bottom').getByRole('link', { name: 'SHOW THE WORKING' })).toBeVisible();
});

test('hovering scans the orbit without the tooltip getting in the way, and a click opens the report', async ({ page, isMobile }) => {
  test.skip(isMobile, 'Hover needs a mouse; the tap test covers phones.');
  await page.goto('/');
  const dots = page.locator('.orbit-dots circle');
  await expect(dots).toHaveCount(fixture.incidents.length);
  const tip = page.locator('.orbit-tip');
  await expect(tip).toHaveCount(0);

  const point = await centreOf(dots.last());
  await page.mouse.move(point.x, point.y);
  await expect(tip).toContainText(latest.headline);
  await expect(tip).toContainText(`SCORE ${latest.scoring.totalPoints}/17`);
  await expect(tip).toContainText('CLICK TO READ THE REPORT');
  await expect(page.locator('.orbit-highlight circle')).toBeVisible();
  // The tooltip never catches the pointer, so the dots beneath it stay reachable.
  expect(await tip.evaluate((element) => getComputedStyle(element).pointerEvents)).toBe('none');

  // Tracing along the record moves the tooltip from dot to dot with no delay.
  const trail = [...fixture.incidents.keys()].filter(onlyOnItsDay).slice(-6);
  expect(trail.length).toBeGreaterThan(2);
  for (const index of trail) {
    const next = await centreOf(dots.nth(index));
    await page.mouse.move(next.x, next.y, { steps: 3 });
    await expect(tip).toContainText(fixture.incidents[index].headline, { timeout: 500 });
  }
  await page.mouse.move(4, 4);
  await expect(tip).toHaveCount(0);

  await page.mouse.move(point.x, point.y);
  await page.mouse.click(point.x, point.y);
  await expect(page).toHaveURL(reportUrl(latest.id));
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(latest.headline);
});

test('a click on a spot shared by same-day incidents pins a card that pages through them', async ({ page, isMobile }) => {
  test.skip(isMobile, 'Hover needs a mouse; the tap test covers phones.');
  // Same-day incidents that leave the clock still are drawn on exactly the same spot.
  const stacked = dates.find((date) => {
    const day = fixture.incidents.filter((incident) => incident.assessment.date === date);
    return day.length >= 3 && day.every((incident) => incident.movementSeconds === 0);
  });
  expect(stacked).toBeDefined();
  const day = fixture.incidents.filter((incident) => incident.assessment.date === stacked);

  await page.goto('/');
  const dots = page.locator('.orbit-dots circle');
  await expect(dots).toHaveCount(fixture.incidents.length);
  const point = await centreOf(dots.nth(dates.indexOf(stacked!)));
  await page.mouse.move(point.x, point.y);
  await expect(page.locator('.orbit-tip')).toContainText(`1 OF ${day.length} ON THIS DAY · CLICK TO SEE ALL`);

  await page.mouse.click(point.x, point.y);
  const card = page.locator('.orbit-card');
  await expect(page.locator('.orbit-tip')).toHaveCount(0);
  await expect(card).toContainText(`1 OF ${day.length} ON THIS DAY`);
  await expect(card.getByRole('link')).toHaveAttribute('href', `#/incidents/${day[0].id}`);
  await card.getByRole('button', { name: 'Next incident on this day' }).click();
  await expect(card).toContainText(`2 OF ${day.length} ON THIS DAY`);
  await expect(card.getByRole('link')).toHaveAttribute('href', `#/incidents/${day[1].id}`);
  await card.getByRole('button', { name: 'Previous incident on this day' }).click();
  await card.getByRole('button', { name: 'Previous incident on this day' }).click();
  await expect(card.getByRole('link')).toHaveAttribute('href', `#/incidents/${day.at(-1)!.id}`);

  // While the card is pinned, hovering elsewhere leaves it alone; a click outside closes it.
  const other = await centreOf(dots.last());
  await page.mouse.move(other.x, other.y, { steps: 5 });
  await expect(page.locator('.orbit-tip')).toHaveCount(0);
  await expect(card).toBeVisible();
  await page.locator('.clock-panel-top').click();
  await expect(card).toHaveCount(0);
});

test('the orbit can be browsed and opened from the keyboard', async ({ page, isMobile }) => {
  test.skip(isMobile, 'Keyboard browsing is checked on desktop.');
  const previous = fixture.incidents.at(-2)!;
  await page.goto('/');
  const browse = page.getByRole('slider', { name: 'Browse the incidents on the orbit' });
  const card = page.locator('.orbit-card');
  await browse.focus();
  await expect(card.getByRole('link')).toHaveAttribute('href', `#/incidents/${latest.id}`);

  await browse.press('ArrowLeft');
  await expect(card.getByRole('link')).toHaveAttribute('href', `#/incidents/${previous.id}`);
  await expect(browse).toHaveAttribute('aria-valuetext', new RegExp(`: ${escapeRegExp(previous.headline)}\\. Score ${previous.scoring.totalPoints} of 17\\.$`));

  // Escape closes the card; any browsing key brings it back, even at the end of the record.
  await browse.press('Escape');
  await expect(card).toHaveCount(0);
  await browse.press('ArrowRight');
  await expect(card.getByRole('link')).toHaveAttribute('href', `#/incidents/${latest.id}`);
  await browse.press('Enter');
  await expect(page).toHaveURL(reportUrl(latest.id));
});

test('tapping an orbit dot keeps its card open on phones, down to 320px wide', async ({ page, isMobile }) => {
  test.skip(!isMobile, 'Tapping needs a touchscreen; the hover test covers desktop.');
  await page.goto('/');
  const dots = page.locator('.orbit-dots circle');
  await expect(dots).toHaveCount(fixture.incidents.length);
  const card = page.locator('.orbit-card');
  const tapOutside = async () => {
    const label = page.locator('.clock-panel-top');
    await label.scrollIntoViewIfNeeded();
    const box = (await label.boundingBox())!;
    await page.touchscreen.tap(box.x + 8, box.y + box.height / 2);
  };

  for (const width of [390, 320]) {
    await page.setViewportSize({ width, height: 844 });
    for (const dot of [dots.first(), dots.last()]) {
      await tapOutside();
      await expect(card).toHaveCount(0);
      const point = await centreOf(dot);
      await page.touchscreen.tap(point.x, point.y);
      await expect(card).toBeVisible();
      await expect(page.locator('.orbit-tip')).toHaveCount(0);
      expect(await cardPlacement(page), `card placement at ${width}px`).toEqual({ onScreen: true, withinOrbit: true, noOverflow: true });
    }
  }

  await expect(card.getByRole('link')).toHaveAttribute('href', `#/incidents/${latest.id}`);
  await card.getByRole('link').tap();
  await expect(page).toHaveURL(reportUrl(latest.id));
});
