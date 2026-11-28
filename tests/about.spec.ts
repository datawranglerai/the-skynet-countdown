import { expect, test } from '@playwright/test';
import { makeApiDatasetFixture } from './fixtures/api-dataset';

const datasetUrl = 'https://api.skynetcountdown.org/dataset';
const aboutHeading = 'Why I built the Skynet Countdown.';

test('opens About from the manifesto and continues to the featured report', async ({ page }) => {
  await page.route(datasetUrl, (route) => route.fulfill({
    json: makeApiDatasetFixture(),
    headers: { 'access-control-allow-origin': '*' },
  }));

  await page.goto('/#/manifesto');
  const byline = page.getByRole('link', { name: 'By datawranglerai' });
  await byline.focus();
  await byline.press('Enter');

  await expect(page).toHaveURL(/#\/about$/);
  await expect(page).toHaveTitle('About | The Skynet Countdown');
  await expect(page.getByRole('heading', { level: 1, name: aboutHeading })).toBeVisible();
  await expect(page.locator('#main-content')).toBeFocused();
  await expect(page.getByRole('link', { name: 'About', exact: true })).toHaveAttribute('aria-current', 'page');

  await page.getByRole('link', { name: 'Read the Medicare portal report' }).click();
  await expect(page).toHaveURL(/#\/incidents\/2026-09-24-openai-medicare-agent$/);
  await expect(page.locator('.report-header h1')).toBeVisible();
});

test('keeps About readable on a narrow screen when the dataset fails', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 800 });
  await page.route(datasetUrl, (route) => route.fulfill({ status: 503, body: 'Unavailable' }));

  await page.goto('/');
  await expect(page.getByRole('heading', { name: 'Couldn’t load the incident record.' })).toBeVisible();
  await page.getByRole('link', { name: 'About', exact: true }).click();

  await expect(page.getByRole('heading', { level: 1, name: aboutHeading })).toBeVisible();
  await expect(page.getByRole('alert')).toHaveCount(0);
  await page.evaluate(() => document.fonts.ready);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320);
});
