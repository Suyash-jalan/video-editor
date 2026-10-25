import { test, expect } from '@playwright/test';
test('upload, insert, split, undo, redo and named version restore through the UI', async ({
  page,
}) => {
  const stamp = Date.now();
  const pageErrors: string[] = [];
  page.on('pageerror', (error) => pageErrors.push(error.message));
  await page.goto('/');
  await page
    .getByLabel('Email', { exact: true })
    .fill(`e2e-${stamp}@example.test`);
  await page
    .getByLabel('Password', { exact: true })
    .fill('long local test password');
  await page
    .getByRole('button', { name: 'Create account', exact: true })
    .click();
  await page
    .getByRole('textbox', { name: 'Project name' })
    .fill(`Manual edit ${stamp}`);
  await page
    .getByRole('button', { name: 'Create project', exact: true })
    .click();
  await page
    .locator('input[type=file]')
    .setInputFiles('fixtures/generated/foundation.mp4');
  const insert = page.getByRole('button', { name: 'Insert', exact: true });
  await expect(insert).toBeEnabled({ timeout: 60000 });
  await insert.click();
  const clips = page.locator('.timeline-clip');
  await expect(clips).toHaveCount(1);
  await expect(
    page.getByText('Saved version 1', { exact: true }),
  ).toBeVisible();
  await page.getByLabel('Version name').fill('Before split');
  await page.getByRole('button', { name: 'Save version', exact: true }).click();
  await expect(
    page.getByRole('button', { name: /Restore Before split/ }),
  ).toBeVisible();
  await clips.first().click();
  await page.getByLabel('Playhead', { exact: true }).press('Home');
  for (let frame = 0; frame < 90; frame++)
    await page.getByLabel('Playhead', { exact: true }).press('ArrowRight');
  await page
    .getByRole('button', { name: 'Split at playhead', exact: true })
    .click();
  await expect(clips).toHaveCount(2);
  await expect(
    page.getByText('Saved version 2', { exact: true }),
  ).toBeVisible();
  await page.getByRole('button', { name: 'Undo', exact: true }).click();
  await expect(clips).toHaveCount(1);
  await expect(
    page.getByText('Saved version 3', { exact: true }),
  ).toBeVisible();
  await page.getByRole('button', { name: 'Redo', exact: true }).click();
  await expect(clips).toHaveCount(2);
  await expect(
    page.getByText('Saved version 4', { exact: true }),
  ).toBeVisible();
  await page.getByRole('button', { name: /Restore Before split/ }).click();
  await expect(clips).toHaveCount(1);
  await expect(
    page.getByText('Saved version 5', { exact: true }),
  ).toBeVisible();
  await expect
    .poll(() =>
      page
        .locator('.preview-stage video')
        .first()
        .evaluate((video) => (video as HTMLVideoElement).readyState),
    )
    .toBeGreaterThanOrEqual(2);
  await page.getByRole('button', { name: 'Play', exact: true }).click();
  await expect
    .poll(() =>
      page
        .locator('.preview-stage video')
        .first()
        .evaluate((video) => (video as HTMLVideoElement).currentTime),
    )
    .toBeGreaterThan(3);
  await page.getByRole('button', { name: 'Pause', exact: true }).click();
  await page
    .getByLabel('Edit instruction', { exact: true })
    .fill('Tighten the first 15 seconds');
  await page.getByRole('button', { name: 'Propose edit', exact: true }).click();
  await expect(
    page.getByRole('button', { name: 'Commit draft', exact: true }),
  ).toBeEnabled({ timeout: 20000 });
  await expect(page.getByTestId('draft-diff')).toBeVisible();
  await expect(
    page.getByText('Saved version 5', { exact: true }),
  ).toBeVisible();
  await page.getByRole('button', { name: 'Commit draft', exact: true }).click();
  await expect(
    page.getByText('Saved version 6', { exact: true }),
  ).toBeVisible();
  await page.getByRole('button', { name: 'Undo', exact: true }).click();
  await expect(
    page.getByText('Saved version 7', { exact: true }),
  ).toBeVisible();
  await expect(clips).toHaveCount(1);
  await page.getByRole('button', { name: 'Redo', exact: true }).click();
  await expect(
    page.getByText('Saved version 8', { exact: true }),
  ).toBeVisible();
  await page
    .getByRole('button', { name: 'Export timeline', exact: true })
    .click();
  const downloadButton = page
    .getByRole('button', { name: 'Download MP4', exact: true })
    .first();
  await expect(downloadButton).toBeVisible({ timeout: 60000 });
  const downloading = page.waitForEvent('download');
  await downloadButton.click();
  const download = await downloading;
  await download.saveAs('.local/e2e-export.mp4');
  expect(pageErrors).toEqual([]);
  await page.screenshot({ path: '.local/manual-edit.png', fullPage: true });
});
