const { test, expect } = require('@playwright/test');

const total = { base: '10.00', extra: '0', other: '0', one_time: '0', total: '10.00' };
const expiry = '2027-02-16T16:00:01Z';

test.beforeEach(async ({ page }) => {
  await page.route('**/api/admin/settings', (route) => route.fulfill({ json: { data: { admin_default_page_size: 5 } } }));
  await page.route('**/ListAgents', (route) => route.fulfill({ contentType: 'application/proto', body: '' }));
  await page.route('**/api/admin/billing/**', (route) => {
    const url = new URL(route.request().url());
    const params = url.searchParams;
    const currency = params.get('currency');
    const pageNumber = Number(params.get('page') ?? '1');
    const pageSize = Number(params.get('page_size') ?? '5');
    const pagination = (count) => ({ total: count, page: pageNumber, page_size: pageSize, pages: Math.ceil(count / pageSize) });
    let data;
    if (url.pathname.endsWith('/overview')) {
      data = {
        currency, timezone: 'Asia/Shanghai', pending_fx_entries: 0, monthly_trend: [],
        summary: { today: total, month: total, year: total, remaining_value: '0.00', expiring_within_30_days: 1 },
      };
    } else if (url.pathname.endsWith('/servers')) {
      data = {
        currency, regions: ['HK'], groups: ['cloud'], pagination: pagination(6),
        items: [{
          client: 'node-' + pageNumber, name: 'Server ' + pageNumber, group: 'cloud', region: '🇭🇰',
          billing_status: 'free', expired_at: expiry, expiry_timezone: 'Asia/Shanghai', remaining_days: 2,
        }],
      };
    } else if (url.pathname.includes('/periods/')) {
      const periods = (params.get('months') ?? params.get('years')).split(',').reverse();
      data = {
        currency, summary: total, available_years: [2026, 2028], pagination: pagination(periods.length),
        items: periods.slice((pageNumber - 1) * pageSize, pageNumber * pageSize)
          .map((period) => ({ ...total, period, status: 'settled' })),
      };
    } else {
      data = {
        currency, pagination: pagination(1),
        items: [{
          id: 0, type: 'base_accrual', day: params.get('from'), client: 'node-1', client_name: 'Drilldown node',
          original_amount: '10.00', original_currency: 'USD', converted_amount: '70.00',
        }],
      };
    }
    return route.fulfill({ json: { status: 'success', data } });
  });
});

test('monthly drilldown keeps the selected currency filters and Beijing period across reload', async ({ page }) => {
  await page.goto('/tests/browser/fixtures/billing.html?tab=monthly&year=2028&month=02');
  await expect(page.getByRole('row', { name: /2028-02/ })).toBeVisible();
  await page.getByRole('button', { name: 'Original currency' }).click();
  await page.getByRole('menuitemcheckbox', { name: 'USD' }).click();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('button', { name: /Original currency.*1/ })).toBeVisible();
  const detailRequest = page.waitForRequest((request) => request.url().includes('/billing/entries?'));
  await page.getByRole('button', { name: 'Details' }).click();
  const detail = new URL((await detailRequest).url()).searchParams;
  expect(detail.get('from')).toBe('2028-02-01');
  expect(detail.get('to')).toBe('2028-02-29');
  expect(detail.get('native_currencies')).toBe('USD');
  await expect(page.getByRole('dialog').getByText('Drilldown node')).toBeVisible();
  await page.getByRole('button', { name: 'Close' }).click();
  await page.getByRole('combobox', { name: 'Month' }).click();
  await page.getByRole('option', { name: 'All months' }).click();
  await expect(page).toHaveURL(/month=all/);
  await page.reload();
  await expect(page.getByRole('tab', { name: 'Monthly' })).toHaveAttribute('aria-selected', 'true');
  await expect(page.getByRole('combobox', { name: 'Month' })).toContainText('All months');
});

test('server pagination restarts when a region filter is selected', async ({ page }) => {
  await page.goto('/tests/browser/fixtures/billing.html');
  await expect(page.getByRole('row', { name: /Server 1/ })).toContainText('2 days left');
  await expect(page.getByRole('img', { name: /HK/ })).toBeVisible();
  await page.getByRole('button', { name: /Next page|下一页/i }).click();
  await expect(page.getByRole('row', { name: /Server 2/ })).toBeVisible();
  await page.getByRole('button', { name: 'Region' }).click();
  const filterRequest = page.waitForRequest((request) => request.url().includes('regions=HK'));
  await page.getByRole('menuitemcheckbox', { name: 'HK' }).click();
  const filter = new URL((await filterRequest).url()).searchParams;
  expect(filter.get('page')).toBe('1');
  expect(filter.get('page_size')).toBe('5');
  await page.keyboard.press('Escape');
  await expect(page.getByRole('row', { name: /Server 1/ })).toBeVisible();
});
