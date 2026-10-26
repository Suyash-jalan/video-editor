import { randomUUID } from 'node:crypto';
import { test, expect } from '@playwright/test';
import { TimelineStore } from '../../apps/api/src/persistence';
import type { Asset } from '../../packages/schema/src/index';
test('creative demo: interrupted upload, partial rejection, reversible commit, independent Shorts and four downloads', async ({
  page,
}) => {
  test.setTimeout(600000);
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto('/');
  await page
    .getByLabel('Email', { exact: true })
    .fill(`creative-${Date.now()}@example.test`);
  await page
    .getByLabel('Password', { exact: true })
    .fill('synthetic creative demo password');
  await page
    .getByRole('button', { name: 'Create account', exact: true })
    .click();
  await page.getByLabel('Project name').fill('Scripted creative demo');
  const creating = page.waitForResponse(
    (r) => r.url().endsWith('/api/projects') && r.request().method() === 'POST',
  );
  await page
    .getByRole('button', { name: 'Create project', exact: true })
    .click();
  const projectId = (await (await creating).json()).id as string;
  let disconnected = false;
  await page.route('**:9000/**', async (route) => {
    if (route.request().method() === 'PUT' && !disconnected) {
      disconnected = true;
      await route.abort('connectionreset');
    } else await route.continue();
  });
  await page
    .locator('input[type=file]')
    .setInputFiles('fixtures/generated/demo-90s.mp4');
  await expect(
    page.getByRole('button', { name: 'Insert', exact: true }),
  ).toBeEnabled({ timeout: 180000 });
  expect(disconnected).toBe(true);
  await page.unroute('**:9000/**');
  // Explicit canned transcript for synthetic sine media, never an ASR claim.
  const store = new TimelineStore(
    process.env.MONGO_URL ??
      'mongodb://localhost:27018/cutline?replicaSet=rs0&directConnection=true',
  );
  await store.ready();
  try {
    await expect
      .poll(
        async () =>
          (await store.db.collection('assets').findOne({ projectId }))?.status,
        { timeout: 180000 },
      )
      .toBe('ready');
    const source = await store.db
      .collection<Asset>('assets')
      .findOne({ projectId }, { projection: { _id: 0 } });
    if (!source) throw new Error('Uploaded fixture missing');
    const words = [
      ...[0, 4].flatMap((start) =>
        'Welcome to this video.'.split(' ').map((text, i) => ({
          text,
          startTicks: Math.round((start + i * 0.3) * 705600000),
          endTicks: Math.round((start + (i + 1) * 0.3) * 705600000),
        })),
      ),
      ...[12, 32, 62].flatMap((start) =>
        'Here is how we explain an important useful idea.'
          .split(' ')
          .map((text, i) => ({
            text,
            startTicks: Math.round((start + i * 0.3) * 705600000),
            endTicks: Math.round((start + (i + 1) * 0.3) * 705600000),
          })),
      ),
    ];
    await store.db.collection('transcripts').updateOne(
      { assetId: source.id },
      {
        $set: {
          words,
          provider: 'mock',
          note: 'Canned synthetic fixture transcript; sine audio contains no speech.',
        },
      },
    );
    for (const kind of ['video', 'music'] as const)
      await store.db.collection('assets').insertOne({
        ...source,
        id: randomUUID(),
        kind,
        license: { name: 'CC0 synthetic fixture' },
        meta: { ...source.meta, name: `Licensed ${kind} fixture` },
      });
  } finally {
    await store.close();
  }
  await page.getByRole('button', { name: 'Insert', exact: true }).click();
  await page
    .getByLabel('Edit instruction', { exact: true })
    .fill(
      'Tighten the first 15 seconds, remove repeated takes, add B-roll and captions and music, and generate three Shorts.',
    );
  await page.getByRole('button', { name: 'Propose edit', exact: true }).click();
  await expect(
    page.getByRole('button', { name: 'Commit draft', exact: true }),
  ).toBeEnabled({ timeout: 30000 });
  await expect(
    page.getByRole('button', { name: 'Save Short project', exact: true }),
  ).toHaveCount(3);
  await page
    .getByRole('button', { name: 'Reject B-roll change', exact: true })
    .click();
  await expect(
    page.getByRole('button', { name: 'Commit draft', exact: true }),
  ).toBeEnabled({ timeout: 30000 });
  await expect(
    page.getByRole('button', { name: 'Reject B-roll change', exact: true }),
  ).toHaveCount(0);
  for (let i = 0; i < 3; i++)
    await page
      .getByRole('button', { name: 'Save Short project', exact: true })
      .first()
      .click();
  await expect(
    page.getByRole('button', { name: 'Save Short project', exact: true }),
  ).toHaveCount(0);
  await page.getByRole('button', { name: 'Commit draft', exact: true }).click();
  await expect(
    page.getByText('Saved version 2', { exact: true }),
  ).toBeVisible();
  await page.getByRole('button', { name: 'Undo', exact: true }).click();
  await expect(
    page.getByText('Saved version 3', { exact: true }),
  ).toBeVisible();
  await expect(page.locator('.timeline-clip')).toHaveCount(1);
  await page.getByRole('button', { name: 'Redo', exact: true }).click();
  await expect(
    page.getByText('Saved version 4', { exact: true }),
  ).toBeVisible();
  async function download(name: string) {
    await page
      .getByRole('button', { name: 'Export timeline', exact: true })
      .click();
    const button = page
      .getByRole('button', { name: 'Download MP4', exact: true })
      .first();
    await expect(button).toBeVisible({ timeout: 180000 });
    const pending = page.waitForEvent('download', { timeout: 30000 });
    await button.click();
    await (await pending).saveAs(`.local/demo-${name}.mp4`);
  }
  await download('main');
  for (let i = 0; i < 3; i++) {
    await page.getByRole('button', { name: 'Projects', exact: true }).click();
    await page
      .locator('.project-card')
      .filter({ hasText: `Short ${i + 1} ·` })
      .click();
    await page.getByLabel('Export preset').selectOption('shorts-1080x1920');
    const video = page.locator('.preview-stage video').first();
    await expect
      .poll(
        () =>
          video.evaluate((element) => (element as HTMLVideoElement).readyState),
        { timeout: 15000 },
      )
      .toBeGreaterThanOrEqual(2);
    await page.getByRole('button', { name: 'Play', exact: true }).click();
    await expect
      .poll(() =>
        video.evaluate((element) => (element as HTMLVideoElement).currentTime),
      )
      .toBeGreaterThan(0.2);
    await page.getByRole('button', { name: 'Pause', exact: true }).click();
    await expect(
      page.getByText('Error: Invalid input', { exact: true }),
    ).toHaveCount(0);
    await download(`short-${i + 1}`);
  }
  expect(errors).toEqual([]);
  await page.screenshot({ path: '.local/creative-demo.png', fullPage: true });
});
