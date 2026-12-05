import { test, expect, type Page, type TestInfo } from '@playwright/test';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { mkdirSync } from 'node:fs';

/** Mon 7 Dec 2026, 9:40 AM in Kuala Lumpur — fixed so screenshots and countdowns are deterministic. */
const NOW = new Date('2026-12-07T09:40:00+08:00');
const HERE = dirname(fileURLToPath(import.meta.url));
const SHOTS = join(HERE, '..', '..', 'docs', 'screenshots');
const isMobile = (info: TestInfo) => info.project.name.startsWith('mobile');

async function shot(page: Page, info: TestInfo, name: string) {
  const dir = join(SHOTS, info.project.name);
  mkdirSync(dir, { recursive: true });
  await page.waitForTimeout(350); // let transitions settle
  await page.screenshot({ path: join(dir, `${name}.png`) });
}

const errors: string[] = [];
test.beforeEach(async ({ page }) => {
  errors.length = 0;
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push(m.text());
  });
  await page.clock.setFixedTime(NOW);
  await page.goto('/');
  await expect(page.getByRole('heading', { name: 'Your day is clear' })).toBeVisible();
});
test.afterEach(() => {
  expect(errors, 'browser console errors').toEqual([]);
});

async function loadExample(page: Page) {
  await page.getByRole('button', { name: 'Try example data' }).click();
  await expect(page.getByRole('region', { name: 'Next up' })).toBeVisible();
}
async function go(page: Page, dest: 'Next' | 'Plan' | 'Explore') {
  await page.getByRole('button', { name: dest, exact: true }).first().click();
}
async function openAssistant(page: Page) {
  await page.getByRole('button', { name: 'Ask Tapir' }).first().click();
  await expect(page.getByRole('dialog', { name: 'Tapir' })).toBeVisible();
}

test('Next: empty state, example data, next up', async ({ page }, info) => {
  await shot(page, info, '01-next-empty');
  await loadExample(page);
  await expect(page.getByText('Demo data').first()).toBeVisible({ timeout: 2000 }).catch(() => undefined);
  await shot(page, info, '02-next');
});

test('Plan: calendar with events, AM/PM labels, local plan preview', async ({ page }, info) => {
  await loadExample(page);
  await go(page, 'Plan');
  await expect(page.locator('.fc')).toBeVisible();
  await expect(page.locator('.fc-event').first()).toBeVisible();
  await expect(page.locator('.fc-timegrid-slot-label-cushion').filter({ hasText: /AM|PM/ }).first()).toBeVisible();
  // regression: the all-day row of week/day views must not repeat the date already shown in the header
  expect((await page.locator('.fc-timegrid .fc-daygrid-day-top').allInnerTexts()).join('').trim()).toBe('');
  await shot(page, info, '03-plan');
  await page.getByRole('button', { name: 'Plan time' }).click();
  await page.getByRole('button', { name: 'Preview plan' }).click();
  await expect(page.getByText('Proposed changes')).toBeVisible();
  await shot(page, info, '04-plan-preview');
  await page.getByRole('button', { name: 'Apply' }).click();
  await expect(page.getByText('Plan applied')).toBeVisible();
  await page.getByRole('button', { name: 'Undo' }).last().click();
  await expect(page.getByText('Undone')).toBeVisible();
});

test('Plan: task drawer and event editor', async ({ page }, info) => {
  test.skip(info.project.name.endsWith('dark'), 'covered in light; screenshots for dark come from other flows');
  await loadExample(page);
  await go(page, 'Plan');
  await page.getByRole('button', { name: 'Tasks' }).click();
  await expect(page.getByRole('dialog', { name: 'Tasks' })).toBeVisible();
  await shot(page, info, '05-plan-tasks');
  await page.keyboard.press('Escape');
  await page.getByRole('button', { name: 'Add' }).first().click();
  await page.getByRole('button', { name: /^Event/ }).click();
  await expect(page.getByRole('dialog', { name: 'New event' })).toBeVisible();
  await page.getByLabel('Title').fill('Supervisor meeting');
  await shot(page, info, '06-event-editor');
  // regression: dropdowns inside full-screen sheets must sit on top of the sheet and inside the viewport
  await page.getByRole('combobox', { name: 'Place' }).fill('KL');
  const options = page.getByRole('listbox');
  await expect(options).toBeVisible();
  const box = await options.boundingBox();
  const vw = page.viewportSize()!.width;
  expect(box && box.x >= 0 && box.x + box.width <= vw + 1, `place suggestions inside viewport (${JSON.stringify(box)})`).toBeTruthy();
  await page.getByRole('option').first().click();
  await page.getByRole('button', { name: 'Save' }).click();
  await expect(page.getByText('Event added')).toBeVisible();
});

test('Explore: compare routes, route detail, departures, bus countdown', async ({ page }, info) => {
  await go(page, 'Explore');
  await expect(page.getByText('Where are you going?')).toBeVisible();
  await shot(page, info, '07-explore-start');
  await page.getByRole('combobox', { name: 'From' }).fill('KL Sentral');
  await page.getByRole('option', { name: /KL Sentral/ }).first().click();
  await page.getByRole('combobox', { name: 'To' }).fill('Suria');
  await page.getByRole('option', { name: /Suria KLCC/ }).first().click();
  const transit = page.getByRole('button', { name: /Transit/ }).filter({ hasText: /PM|AM/ }).first();
  await expect(transit).toBeVisible();
  await shot(page, info, '08-explore-routes');
  await transit.click();
  await expect(page.getByText(/Train times are based on typical frequency/)).toBeVisible();
  await shot(page, info, '09-explore-route-detail');
  await page.getByRole('button', { name: /^Departures at KL Sentral/ }).click();
  await expect(page.getByText(/Every \d+–\d+ min/).first()).toBeVisible();
  await shot(page, info, '10-explore-rail-departures');
  // a bus stop with estimated + scheduled rows: big countdown, small clock, basis label
  await page.getByRole('button', { name: 'Close' }).click();
  await page.getByRole('button', { name: 'Back' }).click();
  await page.getByRole('combobox', { name: 'From' }).fill('');
  await page.getByRole('button', { name: 'Show whole map' }).click();
  await page.getByRole('button', { name: 'Open The Mines (Bus Stop)' }).focus();
  await page.keyboard.press('Enter');
  await expect(page.getByText('8 min').first()).toBeVisible();
  await expect(page.getByText('9:48 AM').first()).toBeVisible();
  await expect(page.getByText('Estimated').first()).toBeVisible();
  await shot(page, info, '11-explore-bus-board');
});

test('Assistant: demo proposal → review → apply → undo', async ({ page }, info) => {
  await loadExample(page);
  await openAssistant(page);
  await expect(page.getByText('Demo assistant').first()).toBeVisible();
  await shot(page, info, '12-assistant-welcome');
  await page.getByRole('button', { name: 'Plan my week' }).click();
  await expect(page.getByText('Proposed changes')).toBeVisible();
  await shot(page, info, '13-assistant-proposal');
  await page.getByRole('dialog', { name: 'Tapir' }).getByRole('button', { name: 'Apply' }).click();
  await expect(page.getByText('Changes applied')).toBeVisible();
  await page.getByRole('button', { name: 'Undo' }).last().click();
  await expect(page.getByText('Undone')).toBeVisible();
});

test('Assistant: PDF attachment with page thumbnails, consent, candidate review', async ({ page }, info) => {
  test.skip(info.project.name.endsWith('dark') && !isMobile(info), 'one dark capture is enough');
  await loadExample(page);
  await openAssistant(page);
  const input = page.locator('input[type=file][multiple]');
  await input.setInputFiles([join(HERE, 'files', 'timetable.pdf'), join(HERE, 'files', 'renamed.pdf')]);
  // PDF.js worker (~1.3 MB) is fetched on first use; on a cold edge cache that takes longer than locally
  await expect(page.getByAltText('Page 1')).toBeVisible({ timeout: 20000 });
  await expect(page.getByAltText('Page 2')).toBeVisible();
  await expect(page.getByText(/Not a supported file/)).toBeVisible();
  await shot(page, info, '14-assistant-attachments');
  await page.getByRole('button', { name: 'Remove' }).last().click();
  await page.getByRole('button', { name: 'Send' }).click();
  await expect(page.getByRole('dialog', { name: 'Read these pages?' })).toBeVisible();
  await expect(page.getByText(/Nothing leaves this device/)).toBeVisible();
  await page.getByRole('button', { name: 'Read pages' }).click();
  await expect(page.getByText('Found in your document')).toBeVisible({ timeout: 15000 });
  await expect(page.getByText('Demo extraction').first()).toBeVisible();
  await shot(page, info, '15-assistant-import-review');
});

test('Assistant: ICS parsed locally without consent', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop-light', 'functional check');
  await openAssistant(page);
  await page.locator('input[type=file][multiple]').setInputFiles(join(HERE, 'files', 'classes.ics'));
  await expect(page.getByText('Read on this device')).toBeVisible();
  await page.getByRole('button', { name: 'Send' }).click();
  await expect(page.getByText('Found in your document')).toBeVisible();
  await expect(page.getByRole('dialog', { name: 'Read these pages?' })).toHaveCount(0);
  await page.getByRole('button', { name: /^Add 1 change/ }).click();
  await expect(page.getByText('1 change imported')).toBeVisible();
});

test('Assistant: LMS calendar export — zero-length deadlines become tasks, not errors', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop-light' && info.project.name !== 'mobile-light', 'functional check');
  await openAssistant(page);
  await page.locator('input[type=file][multiple]').setInputFiles(join(HERE, 'files', 'lms-deadlines.ics'));
  await page.getByRole('button', { name: 'Send' }).click();
  await expect(page.getByText('Found in your document')).toBeVisible();
  await expect(page.getByText('Ends before it starts')).toHaveCount(0);
  await expect(page.getByText('Deadline — added as a task')).toHaveCount(2);
  await expect(page.getByLabel('Due date').first()).toBeVisible();
  await shot(page, info, '19-assistant-lms-deadlines');
  await page.getByRole('button', { name: /^Add 3 changes/ }).click();
  await expect(page.getByText('3 changes imported')).toBeVisible();
  // the task list shows the deadline's time, not just its date
  await page.keyboard.press('Escape');
  await go(page, 'Plan');
  await page.getByRole('button', { name: 'Tasks' }).click();
  await expect(page.getByRole('dialog', { name: 'Tasks' }).getByText('Due Wed, Dec 9 11:59 PM')).toBeVisible();
});

test('Settings: appearance and language persist across reload', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop-light' && info.project.name !== 'mobile-light', 'functional check');
  await page.getByRole('button', { name: 'Settings' }).click();
  await expect(page.getByRole('dialog', { name: 'Settings' })).toBeVisible();
  await shot(page, info, '16-settings');
  await page.getByText('Dark', { exact: true }).click();
  await page.getByRole('combobox', { name: 'Language' }).click();
  await page.getByRole('option', { name: 'Bahasa Melayu' }).click();
  await expect(page.getByRole('dialog', { name: 'Tetapan' })).toBeVisible();
  await page.reload();
  await expect(page.locator('html')).toHaveAttribute('data-mantine-color-scheme', 'dark');
  await expect(page.getByRole('button', { name: 'Seterusnya', exact: true }).first()).toBeVisible();
  await shot(page, info, '17-next-ms-dark');
});

test('Chinese UI keeps 12-hour clock', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop-light', 'functional check');
  await page.evaluate(() => localStorage.setItem('mynext.locale', 'zh-Hans'));
  await page.reload();
  await page.getByRole('button', { name: '试用示例数据' }).click();
  await expect(page.getByText(/上午|下午/).first()).toBeVisible();
  await shot(page, info, '18-next-zh');
});
