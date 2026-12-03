const { expect, test } = require('@playwright/test');

test('configure, filter, and remove latency rules independently of packet loss', async ({ page }) => {
  const taskId = '9007199254740993';
  const latencyRules = new Map();
  const edits = [];
  await page.route('**/api/admin/settings', (route) => route.fulfill({ json: { data: {} } }));
  await page.route('**/api/admin/notification/ping-loss/', (route) =>
    route.fulfill({ json: { data: [{
      id: 7, client: 'a', task_id_decimal: taskId, enable: true,
      loss_threshold: 5, window_seconds: 60, minimum_samples: 1, cooldown_seconds: 300,
    }] } }));
  await page.route('**/api/admin/notification/ping-latency/', (route) =>
    route.fulfill({ json: { data: [...latencyRules.values()] } }));
  await page.route('**/api/admin/notification/ping-latency/batch', async (route) => {
    const { notifications } = route.request().postDataJSON();
    edits.push(notifications);
    notifications.forEach((rule) => {
      const id = latencyRules.get(rule.client)?.id ?? latencyRules.size + 1;
      latencyRules.set(rule.client, {
        ...rule, id, alert_state: rule.mode === 'fixed' ? 'high' : 'normal',
        baseline_status: 'warming', baseline_samples: 12,
      });
    });
    await route.fulfill({ status: 204 });
  });
  await page.route('**/api/admin/notification/ping-latency/delete', async (route) => {
    const { id } = route.request().postDataJSON();
    for (const [client, rule] of latencyRules) {
      if (id.includes(rule.id)) latencyRules.delete(client);
    }
    await route.fulfill({ status: 204 });
  });

  const fixture = '/tests/browser/fixtures/ping-alerts.html';
  await page.goto(fixture);
  const a = page.getByRole('row', { name: /Node A/ });
  const b = page.getByRole('row', { name: /Node B/ });
  const dialog = page.getByRole('dialog');
  await expect(a).toContainText('5.0%');

  await page.getByRole('tab', { name: 'Latency anomaly' }).click();
  await page.getByRole('button', { name: 'Select All', exact: false }).click();
  await page.getByRole('button', { name: 'Batch configure' }).click();
  await expect(dialog.getByRole('combobox', { name: 'Baseline mode' })).toHaveText('Adaptive baseline');
  await dialog.getByRole('button', { name: 'Save' }).click();
  await expect(a).toContainText('Learning (12 / 30)');
  expect(edits[0].map((rule) => rule.client)).toEqual(['a', 'b']);
  expect(edits[0][0]).toMatchObject({ task_id_decimal: taskId, mode: 'adaptive', window_seconds: 300 });
  expect(edits[0][0].loss_threshold).toBeUndefined();

  await a.getByRole('button', { name: 'Edit', exact: true }).click();
  await dialog.getByRole('combobox', { name: 'Baseline mode' }).click();
  await page.getByRole('option', { name: 'Fixed baseline' }).click();
  await dialog.getByRole('spinbutton', { name: 'Baseline (ms)', exact: true }).fill('70');
  await dialog.getByRole('spinbutton', { name: 'Upper limit (ms)' }).fill('95');
  await dialog.getByRole('button', { name: 'Save' }).click();
  await expect(a).toContainText('Latency high');
  await expect(b).toContainText('Learning (12 / 30)');
  expect(edits[1][0]).toMatchObject({ mode: 'fixed', fixed_baseline_ms: 70, upper_ms: 95 });

  await page.goto(`${fixture}?state=active&type=latency`);
  await expect(a).toContainText('Latency high');
  await expect(b).toHaveCount(0);
  await a.getByRole('button', { name: 'Delete', exact: true }).click();
  await dialog.getByRole('button', { name: 'Delete', exact: true }).click();
  await expect(a).toHaveCount(0);
  await page.getByRole('tab', { name: 'Packet loss' }).click();
  await page.goto(fixture);
  await expect(a).toContainText('5.0%');
});
