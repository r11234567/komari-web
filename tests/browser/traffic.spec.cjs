const { test, expect } = require('@playwright/test');

test('the live bar exposes RX, TX and coverage while socket totals stay separate', async ({ page }) => {
  await page.goto('/tests/browser/fixtures/traffic.html');
  const today = page.getByText('Observed on interface today (UTC+08:00)', { exact: true }).locator('..');
  await expect(today).toContainText('eth0 · ↓ 71 MB · ↑ 80 MB');
  await expect(today).toContainText('600 of 72600 seconds covered');
  const bar = page.getByRole('button', { name: /151 MB/ });
  await bar.hover();
  const detail = page.getByRole('status');
  await expect(detail).toContainText('71 MB');
  await expect(detail).toContainText('80 MB');
  await expect(detail).toContainText(/600\s*\/\s*600/);
  await bar.click();
  await expect(bar).toHaveAttribute('aria-pressed', 'true');
  await bar.press('Escape');
  await expect(detail).toHaveCount(0);
  const workload = page.getByRole('row', { name: /gateway.service/ });
  await expect(workload).toContainText('69 MB');
  await expect(workload).toContainText('76 MB');
});
