const { expect, test } = require('@playwright/test');

test('single and bulk report settings send both content flags and preserve a billing-only selection', async ({ page }) => {
  const settings = new Map();
  const edits = [];
  await page.route('**/api/admin/notification/traffic-report/', (route) =>
    route.fulfill({ json: { data: [...settings.values()] } }));
  await page.route('**/api/admin/notification/traffic-report/edit', async (route) => {
    const rows = route.request().postDataJSON();
    edits.push(rows);
    for (const row of rows) {
      if (row.enable && !row.include_traffic && !row.include_billing) {
        return route.fulfill({ status: 400, json: { message: 'Report content is required' } });
      }
    }
    rows.forEach((row) => settings.set(row.client, row));
    await route.fulfill({ status: 204 });
  });
  await page.goto('/tests/browser/fixtures/traffic-report.html');

  const dialog = page.getByRole('dialog');
  const traffic = dialog.getByRole('checkbox', { name: 'Traffic received and sent' });
  const billing = dialog.getByRole('checkbox', { name: 'Billable traffic' });
  const rowA = page.getByRole('row', { name: /Node A/ });
  await rowA.getByRole('button', { name: 'Edit' }).click();
  await dialog.getByRole('switch', { name: 'Status' }).click();
  for (const name of ['Daily', 'Weekly', 'Monthly']) {
    await dialog.getByRole('checkbox', { name, exact: true }).check();
  }
  await expect(traffic).toBeChecked();
  await expect(billing).not.toBeChecked();
  await dialog.getByRole('button', { name: 'Save' }).click();
  await expect(rowA).toContainText('Enabled');
  const initial = {
    client: 'a', enable: true, daily: true, weekly: true, monthly: true,
    include_traffic: true, include_billing: false,
  };
  expect(edits).toEqual([[initial]]);

  const rowB = page.getByRole('row', { name: /Node B/ });
  await rowA.getByRole('checkbox').check();
  await rowB.getByRole('checkbox').check();
  await page.getByRole('button', { name: 'Batch Edit' }).click();
  await traffic.uncheck();
  await dialog.getByRole('button', { name: 'Save' }).click();
  await expect(page.getByText('Select at least one report content type when enabling traffic reports')).toBeVisible();
  expect(edits).toHaveLength(1);

  await billing.check();
  await dialog.getByRole('button', { name: 'Save' }).click();
  await expect(rowB).toContainText('Enabled');
  const billingOnly = { ...initial, include_traffic: false, include_billing: true };
  expect(edits[1]).toEqual([billingOnly, { ...billingOnly, client: 'b' }]);
  await rowB.getByRole('button', { name: 'Edit' }).click();
  await expect(traffic).not.toBeChecked();
  await expect(billing).toBeChecked();
});
