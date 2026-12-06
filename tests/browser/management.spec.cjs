const { test, expect } = require('@playwright/test');

for (const screen of ['plugin-config', 'plugin-config-dialog']) {
  test(`${screen} formats legacy plugin notes as inert rich text`, async ({ page }) => {
    await page.goto(`/tests/browser/fixtures/management.html?screen=${screen}`);
    const note = page.locator('.km-config-textbox').first();
    await expect(note.locator('b')).toHaveText('前置提示');
    await expect(note.locator('b')).toBeVisible();
    const documentation = note.getByRole('link', { name: '插件文档' });
    await expect(documentation).toHaveAttribute('href', 'https://example.com/docs');
    await expect(documentation).toHaveAttribute('rel', 'noopener noreferrer');
    await expect(note.locator('a').filter({ hasText: '无效链接' })).not.toHaveAttribute('href');
    await expect(note.locator('[style], input')).toHaveCount(0);
    await expect(page.locator('.km-config-textbox').nth(1)).toHaveText('CPU < 90% 保持两行');
    await expect(page.getByText('节点断连宽限期')).toBeVisible();
  });
}

test('notifier addresses span the card and save only changed values', async ({ page }, testInfo) => {
  await page.route('**/api/me', route => route.fulfill({ json: { logged_in: true } }));
  await page.route('**/api/admin/settings', route => route.fulfill({ json: { data: {} } }));
  await page.route('**/api/admin/settings/https', route => route.fulfill({ json: { data: {} } }));
  await page.goto('/tests/browser/fixtures/management.html?screen=network-settings');
  const card = page.locator('.km-setting-card').filter({ hasText: 'JavaScript 通知器访问内网' });
  const addresses = card.getByRole('textbox', { name: '允许访问的地址' });
  const save = card.getByRole('button', { name: '保存授权' });
  await expect(addresses).toBeEnabled();
  await expect(save).toBeDisabled();
  for (const width of [1280, 390]) {
    await page.setViewportSize({ width, height: 900 });
    const cardBox = await card.boundingBox();
    const inputBox = await addresses.boundingBox();
    expect(cardBox.width - inputBox.width).toBeLessThan(44);
    expect(inputBox.height).toBeGreaterThan(65);
    expect(inputBox.x + inputBox.width).toBeLessThanOrEqual(width);
    await card.screenshot({ path: testInfo.outputPath(`notifier-${width}.png`) });
  }
  await addresses.fill('192.168.1.10:8443\n192.168.1.20:443');
  await expect(save).toBeEnabled();
  await save.click();
  await expect(page.getByRole('dialog', { name: 'JavaScript 通知器访问内网' })).toBeVisible();
});

test('About shows the fork README, resolves relative links and keeps a direct fallback', async ({ page }) => {
  const raw = 'https://raw.githubusercontent.com/r11234567/komari/main/README.md';
  const github = 'https://github.com/r11234567/komari/blob/main/';
  let available = true;
  await page.route(raw, route => available
    ? route.fulfill({ contentType: 'text/markdown', body: '# Komari fork\n\n[Documentation](docs/README.md)' })
    : route.fulfill({ status: 503 }));
  const location = '/tests/browser/fixtures/management.html?screen=about&lng=en';
  await page.goto(location);
  await page.getByRole('radio', { name: 'Readme', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Komari fork' })).toBeVisible();
  await expect(page.getByRole('link', { name: 'Documentation' })).toHaveAttribute('href', github + 'docs/README.md');
  await expect(page.locator(`a[href="${github}README.md"]`)).toBeVisible();
  available = false;
  await page.reload();
  await page.getByRole('radio', { name: 'Readme', exact: true }).click();
  await expect(page.locator(`a[href="${github}README.md"]`)).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Komari fork' })).toHaveCount(0);
});

test('CSV export explains a missing worker and enables the responsive form after refresh', async ({ page }, testInfo) => {
  const backendDiagnostic = 'strict background export worker unavailable; configure the isolated Linux worker with a verified CPU cap';
  let detected = false;
  let available = false;
  let failSubmission = false;
  await page.route('**/api/me', route => route.fulfill({ json: { logged_in: true, uuid: 'synthetic-operator' } }));
  await page.route('**/api/admin/history/export/retention', route => route.fulfill({ json: {
    status: 'success', data: { worker_detected: detected, worker_available: available, worker_error: backendDiagnostic, resource_hours: 720, ping_hours: 720 },
  } }));
  await page.route('**/api/admin/history/export', route => {
    if (route.request().method() === 'POST') {
      if (failSubmission) {
        available = false;
        return route.fulfill({ status: 503, json: { status: 'error', message: backendDiagnostic } });
      }
      return route.fulfill({ status: 202, json: { status: 'success', data: { id: 'created-export' } } });
    }
    return route.fulfill({ json: { status: 'success', data: [] } });
  });

  await page.setViewportSize({ width: 1280, height: 920 });
  await page.goto('/tests/browser/fixtures/management.html?screen=exports&lng=zh-CN');
  const card = page.getByTestId('history-export-card');
  const submit = card.getByTestId('create-background-export');
  const status = card.getByRole('status');
  const refresh = card.getByRole('button', { name: '刷新任务列表', exact: true });
  await expect(status).toHaveText('CSV 导出 Worker 未安装或未启动');
  await expect(card.getByRole('link', { name: '安装文档' })).toHaveAttribute('href', 'https://github.com/r11234567/komari/blob/main/docs/guides/operations/history-export.md');
  await expect(card).not.toContainText(backendDiagnostic);
  await expect(submit).toBeDisabled();
  await expect(card.getByRole('combobox').first()).toHaveText('Fixture node');
  const desktopSelects = await card.getByRole('combobox').evaluateAll(fields => fields.map(field => field.getBoundingClientRect().top));
  expect(new Set(desktopSelects).size).toBe(1);
  await page.locator('.km-setting-card').screenshot({ path: testInfo.outputPath('csv-export-desktop.png') });

  detected = true;
  await refresh.click();
  await expect(status).toHaveText('CSV 导出 Worker 暂不可用');
  await expect(submit).toBeDisabled();

  await page.setViewportSize({ width: 390, height: 920 });
  const mobileSelects = await card.getByRole('combobox').evaluateAll(fields => fields.map(field => field.getBoundingClientRect().top));
  expect(mobileSelects[1]).toBeGreaterThan(mobileSelects[0]);
  expect(mobileSelects[2]).toBeGreaterThan(mobileSelects[1]);
  await card.getByRole('combobox').nth(2).click();
  await page.getByRole('option', { name: '图表汇总 CSV' }).click();
  const interval = card.getByRole('spinbutton', { name: '间隔（秒，0 为自动）' });
  await interval.fill('60');
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  await page.locator('.km-setting-card').screenshot({ path: testInfo.outputPath('csv-export-mobile.png') });

  available = true;
  await refresh.click();
  await expect(status).toHaveCount(0);
  await expect(submit).toBeEnabled();
  const post = page.waitForRequest(request => request.method() === 'POST' && new URL(request.url()).pathname === '/api/admin/history/export');
  await submit.click();
  expect((await post).postDataJSON()).toMatchObject({ uuid: 'synthetic-node', category: 'resource', mode: 'summary', aggregation: 'avg', interval_seconds: 60, hours: 24 });
  await expect(submit).toBeEnabled();

  failSubmission = true;
  await submit.click();
  await expect(status).toHaveText('CSV 导出 Worker 暂不可用');
  await expect(submit).toBeDisabled();
  await expect(card).not.toContainText(backendDiagnostic);
});

for (const language of ['zh-CN', 'en']) {
  const zh = language === 'zh-CN';
  test(`plugin history is compact, localized and revokes without 2FA (${language})`, async ({ page }, testInfo) => {
    await page.goto(`/tests/browser/fixtures/management.html?lng=${language}`);
    await page.getByRole('button', { name: zh ? '授权记录' : 'Approvals', exact: true }).click();
    const dialog = page.getByRole('dialog');
    await expect(dialog.getByRole('heading', { name: zh ? '插件授权' : 'Plugin authorization', exact: true })).toHaveCount(1);
    await expect(dialog.getByText(zh ? '已授权' : 'Approved', { exact: true })).toHaveCount(2);
    await expect(dialog.getByText(/SHA-256:/).first()).not.toBeVisible();
    const bounds = await dialog.boundingBox();
    expect(bounds.width).toBeLessThanOrEqual(622);
    expect(bounds.height).toBeLessThan(600);
    await testInfo.attach(`plugin-dialog-${language}.png`, { body: await page.screenshot(), contentType: 'image/png' });
    await dialog.locator('summary').first().click();
    await expect(dialog.getByText(zh ? '来源: 已有安装' : 'Source: Existing installation', { exact: true })).toBeVisible();
    if (zh) await expect(dialog.getByText('Existing installation snapshot', { exact: true })).toHaveCount(0);
    await dialog.getByRole('button', { name: zh ? '撤销授权' : 'Revoke authorization', exact: true }).first().click();
    const confirmation = page.getByRole('alertdialog');
    await expect(confirmation).toBeVisible();
    await expect(confirmation.locator('input')).toHaveCount(0);
    expect(await page.evaluate(() => window.managementAudit.calls)).toEqual([]);
    await confirmation.getByRole('button', { name: zh ? '撤销授权' : 'Revoke authorization', exact: true }).click();
    await expect.poll(() => page.evaluate(() => window.managementAudit.calls)).toEqual([{ action: 'revoke', proof: false }]);
    await expect(dialog.getByText(zh ? '已撤销' : 'Revoked', { exact: true })).toBeVisible();
  });

  test(`deleting a token needs confirmation and removes it from the list (${language})`, async ({ page }) => {
    await page.goto(`/tests/browser/fixtures/management.html?screen=tokens&lng=${language}`);
    const remove = { name: zh ? '删除' : 'Delete', exact: true };
    await page.getByRole('button', remove).click();
    const confirmation = page.getByRole('alertdialog');
    await confirmation.getByRole('button', { name: zh ? '取消' : 'Cancel', exact: true }).click();
    expect(await page.evaluate(() => window.managementAudit.calls)).toEqual([]);
    await page.getByRole('button', remove).click();
    await confirmation.getByRole('button', remove).click();
    await expect.poll(() => page.evaluate(() => window.managementAudit.calls)).toEqual([{ action: 'revoke-token', proof: false }]);
    await expect(page.getByText('Fixture reader', { exact: true })).toHaveCount(0);
    await expect(page.getByText(zh ? '暂无 API Token。' : 'No API tokens.')).toBeVisible();
  });
}

test('deleting the last token on page 2 returns to page 1', async ({ page }) => {
  await page.goto('/tests/browser/fixtures/management.html?screen=tokens&lng=en&paged=1');
  await page.getByRole('button', { name: 'Next', exact: true }).click();
  const row = page.getByRole('row', { name: /Fixture reader/ });
  await row.getByRole('button', { name: 'Delete', exact: true }).click();
  await page.getByRole('alertdialog').getByRole('button', { name: 'Delete', exact: true }).click();
  await expect(page.getByText('Page 1 · 25 tokens')).toBeVisible();
  await expect(page.getByText('Reader 25', { exact: true })).toBeVisible();
});
test('QGA first-use switch uses the negotiated install action without prior consent', async ({ page }) => {
  for (const legacy of [false, true]) {
    await page.goto('/tests/browser/fixtures/management.html?screen=qga' + (legacy ? '&legacy' : ''));
    await page.getByRole('button', { name: '编辑新版本' }).click();
    const toggle = page.getByRole('checkbox', { name: 'QGA 操作审计' });
    if (legacy) await expect(toggle).toBeDisabled();
    else {
      await toggle.click();
      await expect(toggle).toBeChecked();
      await expect(page.getByText(/Host 会自动安装并启用内置的 QGA/)).toBeVisible();
    }
  }
});

test('QGA history separates journal events from archives and refreshes after an error', async ({ page }, testInfo) => {
  let available = false;
  await page.route('**/api/admin/qga/operations', route => available
    ? route.fulfill({ json: { data: [
      { id: '1', node: 'node-debian', node_name: 'Debian fixture', operation: 'exec_status_requested', observed_at: '2026-11-26T13:33:24Z' },
      { id: '2', node: 'node-rocky', node_name: 'Rocky fixture', operation: 'helper_unavailable', observed_at: '2026-11-26T13:33:15Z' },
    ] } })
    : route.fulfill({ status: 503 }));
  await page.route('**/komari.diag.v1.SealedRecordService/List', route => route.fulfill({ json: Buffer.from(JSON.stringify([
    { name: `${'1'.repeat(32)}-${'2'.repeat(32)}-00000000000000000001.tar.gz`, size: 221184, stored_at: '2026-11-26T14:00:00Z' },
  ])).toString('base64') }));
  await page.goto('/tests/browser/fixtures/management.html?screen=qga-history');
  await expect(page.getByRole('heading', { name: 'QGA 监测' })).toBeVisible();
  await expect(page.getByRole('alert')).toHaveText('无法加载 QGA 审计事件。');
  await expect(page.getByRole('button', { name: '下载 .tar.gz' })).toBeVisible();
  available = true;
  await page.getByRole('button', { name: '刷新', exact: true }).click();
  await expect(page.getByRole('row', { name: /查询执行状态.*Debian fixture/ })).toBeVisible();
  await expect(page.getByRole('row', { name: /审计组件不可用.*Rocky fixture/ })).toBeVisible();
  await expect(page.getByRole('alert')).toHaveCount(0);
  await page.screenshot({ path: testInfo.outputPath('qga-desktop.png') });
  await page.setViewportSize({ width: 390, height: 880 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  const download = await page.getByRole('button', { name: '下载 .tar.gz' }).boundingBox();
  expect(download.x + download.width).toBeLessThanOrEqual(390);
  await page.screenshot({ path: testInfo.outputPath('qga-mobile.png') });
});
