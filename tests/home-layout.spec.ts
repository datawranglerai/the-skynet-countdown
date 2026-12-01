import { expect, test } from '@playwright/test';
import { makeApiDatasetFixture } from './fixtures/api-dataset';

const fixture = makeApiDatasetFixture();

test.beforeEach(async ({ page }) => {
  await page.route('https://api.skynetcountdown.org/dataset', (route) => route.fulfill({ json: fixture, headers: { 'access-control-allow-origin': '*' } }));
});

function layout(page: import('@playwright/test').Page) {
  return page.evaluate(() => {
    const box = (selector: string) => document.querySelector(selector)!.getBoundingClientRect();
    const h1 = document.querySelector('.hero h1')!;
    return {
      head: box('.clock-head').toJSON(),
      orbit: box('.clock-instrument').toJSON(),
      details: box('.clock-details').toJSON(),
      headlineLines: Math.round(h1.getBoundingClientRect().height / parseFloat(getComputedStyle(h1).lineHeight)),
      overflow: document.documentElement.scrollWidth > innerWidth + 1,
      viewport: innerHeight,
    };
  });
}

test('the homepage opens with a headline band over the clock instrument', async ({ page }) => {
  await page.goto('/');
  await expect(page.getByRole('heading', { level: 1, name: 'THE FUTURE IS NOT SET.' })).toBeVisible();
  await expect(page.locator('.hero-intro')).toContainText('But we’re keeping score.');
  await expect(page.locator('.hero-intro').getByRole('link', { name: 'Browse the archive' })).toBeVisible();
  await expect(page.getByText('THE TERMINATOR REFERENCE IS A JOKE.')).toHaveCount(0);
  await expect(page.locator('.stats-strip')).toHaveCount(0);
  await expect(page.locator('h2', { hasText: 'How the clock has moved.' })).toHaveCount(0);

  // The record figures moved from the old stats strip into the instrument.
  const figures = page.locator('.clock-record > div');
  await expect(figures.locator('dt')).toHaveText(['INCIDENTS', 'EVIDENCE POINTS', 'FULL TRIFECTAS', 'LATEST INCIDENT']);
  const trifectas = fixture.incidents.filter((incident) => incident.assessment.fullTrifecta).length;
  await expect(figures.locator('dd').nth(0)).toHaveText(String(fixture.incidents.length).padStart(2, '0'));
  await expect(figures.locator('dd').nth(1)).toHaveText(String(fixture.totalPoints));
  await expect(figures.locator('dd').nth(2)).toHaveText(String(trifectas).padStart(2, '0'));
  await expect(figures.locator('dd time')).toHaveAttribute('datetime', fixture.lastUpdated);
});

test('on desktop the orbit sits beside its reading, record and legend, all on the first screen', async ({ page, isMobile }) => {
  test.skip(isMobile, 'The side-by-side layout is for wide screens.');
  for (const [width, height] of [[1440, 900], [1280, 800], [1024, 768]]) {
    await page.setViewportSize({ width, height });
    await page.goto('/');
    await expect(page.locator('.orbit-dots circle')).toHaveCount(fixture.incidents.length);
    await page.evaluate(() => document.fonts.ready);
    const { head, orbit, details, headlineLines, overflow, viewport } = await layout(page);
    expect(headlineLines, `headline on one line at ${width}px`).toBe(1);
    expect(head.left, `reading beside the orbit at ${width}px`).toBeGreaterThanOrEqual(orbit.right);
    expect(details.left).toBeGreaterThanOrEqual(orbit.right);
    expect(details.top).toBeGreaterThanOrEqual(head.bottom);
    expect(Math.max(orbit.bottom, details.bottom), `instrument on the first screen at ${width}x${height}`).toBeLessThanOrEqual(viewport);
    expect(overflow).toBe(false);
  }
});

test('on phones the instrument stacks in reading order without overflow', async ({ page, isMobile }) => {
  test.skip(!isMobile, 'The stacked layout is for narrow screens.');
  for (const width of [390, 320]) {
    await page.setViewportSize({ width, height: 844 });
    await page.goto('/');
    await expect(page.locator('.orbit-dots circle')).toHaveCount(fixture.incidents.length);
    await page.evaluate(() => document.fonts.ready);
    const { head, orbit, details, overflow } = await layout(page);
    expect(orbit.top, `orbit below the reading at ${width}px`).toBeGreaterThanOrEqual(head.bottom);
    expect(details.top, `record and legend below the orbit at ${width}px`).toBeGreaterThanOrEqual(orbit.bottom);
    expect(overflow).toBe(false);
  }
});
