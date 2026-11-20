import { expect } from '@playwright/test';
import { test } from '../isolated-webkit-test';
import { PNG } from 'pngjs';
import pixelmatch from 'pixelmatch';
import { installProbes } from './fixtures/probes';
import type {} from './fixtures/glyph-atlas';
// Core-only coverage is unsupported; retain every ECS behavioral assertion.
for (const backend of ['ecs']) {
  test(`${backend} shared snapshots preserve peers across edits, deletion and export`, async ({
    page,
  }) => {
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await page.addInitScript(installProbes);
    async function load(privateAtlas: boolean) {
      await page.goto(
        `/glyph-atlas.html?backend=${backend}&private=${Number(privateAtlas)}`,
      );
      await expect(page.locator('output')).toHaveText('Ready');
      await page.evaluate(() =>
        window.mixedRenderer.configure(100, 'grouped', false),
      );
      await page.evaluate(() => window.mixedRenderer.editText(['AB', 'BA']));
      const permutations = PNG.sync.read(
        await page.locator('canvas').screenshot(),
      );
      await page.evaluate(() => window.mixedRenderer.editText('AA'));
      const initial = await page.evaluate(() => window.mixedRenderer.state());
      const before = PNG.sync.read(await page.locator('canvas').screenshot());
      const removed = await page.evaluate(() =>
        window.mixedRenderer.removeTexts(1),
      );
      expect(removed.visible).toBe(99);
      if (!privateAtlas)
        expect(removed.resources.map((c) => c.live.Texture)).toEqual(
          initial.resources.map((c) => c.live.Texture),
        );
      const uploads = await page.evaluate(
        () => window.glyphAtlasProbe().atlasUploads,
      );
      await page.evaluate(async () => {
        // Adding an already-loaded face need not emit a loading event.
        const font = new FontFace(
          'AtlasStateProbe',
          `url(${window.glyphAtlasFontURL})`,
        );
        await font.load();
        (
          document.fonts as FontFaceSet & { add(face: FontFace): FontFaceSet }
        ).add(font);
        await window.mixedRenderer.editOneText(0, 'AAA');
      });
      expect(
        await page.evaluate(() => window.glyphAtlasProbe().atlasUploads),
      ).toBeGreaterThan(uploads);
      const fontChanged = PNG.sync.read(
        await page.locator('canvas').screenshot(),
      );
      // Return the peer to the exact same state after cycling through >2 atlas
      // snapshots, then compare its actual pixels and exported image.
      const live: number[] = [];
      const bindings: number[] = [];
      for (let i = 0; i < 12; i++) {
        const state = await page.evaluate(
          (content) => window.mixedRenderer.editOneText(0, content),
          ['Ω中', 'AB', 'XYZ'][i % 3],
        );
        if (i >= 3) {
          live.push(state.resources.reduce((n, c) => n + c.live.Texture, 0));
          bindings.push(
            (await page.evaluate(() => window.lifecycleProbes.bindings())).live,
          );
        }
      }
      expect(new Set(live).size).toBe(1);
      expect(new Set(bindings).size).toBe(1);
      await page.evaluate(() => window.mixedRenderer.editOneText(0, 'Ω中'));
      const after = PNG.sync.read(await page.locator('canvas').screenshot());
      const data = await page.evaluate(() => window.mixedRenderer.raster());
      const exported = PNG.sync.read(Buffer.from(data.split(',')[1], 'base64'));
      const cleared = await page.evaluate(() =>
        window.mixedRenderer.removeTexts(1000),
      );
      expect(cleared.visible).toBe(80);
      expect(cleared.webglError).toBe(0);
      const baseline = await page.evaluate(() =>
        window.mixedRenderer.destroy(),
      );
      const resources = await page.evaluate(() =>
        window.lifecycleProbes.resources(),
      );
      if (backend === 'core') expect(resources).toEqual(baseline);
      else
        expect(
          resources.every((c) => Object.values(c.live).every((n) => n === 0)),
        ).toBe(true);
      return { initial, permutations, before, fontChanged, after, exported };
    }
    const shared = await load(false),
      independent = await load(true);
    const textures = (r: typeof shared) =>
      r.initial.resources.reduce((n, c) => n + c.live.Texture, 0);
    expect(textures(shared)).toBeLessThan(textures(independent));
    for (const key of [
      'permutations',
      'before',
      'fontChanged',
      'after',
      'exported',
    ] as const) {
      const a = shared[key],
        b = independent[key];
      expect([a.width, a.height]).toEqual([b.width, b.height]);
      expect(
        pixelmatch(a.data, b.data, null, a.width, a.height, { threshold: 0.1 }),
      ).toBeLessThan(10);
    }
    expect(errors).toEqual([]);
  });
}

test('ecs glyph peers survive edit churn, edited-node deletion, culling and serialized reopen', async ({
  page,
}) => {
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.addInitScript(installProbes);
  await page.goto('/glyph-atlas.html?backend=ecs');
  await expect(page.locator('output')).toHaveText('Ready');
  await page.evaluate(() =>
    window.mixedRenderer.configure(100, 'grouped', false),
  );
  await page.evaluate(() => window.mixedRenderer.editText('AB'));
  // Establish the expected surviving peers before the churned node is restored.
  await page.evaluate(() => window.mixedRenderer.removeTexts(1));
  const surviving = PNG.sync.read(await page.locator('canvas').screenshot());
  const survivingExport = await page.evaluate(() =>
    window.mixedRenderer.raster(),
  );
  await page.evaluate(() => window.mixedRenderer.destroy());
  expect(
    (await page.evaluate(() => window.lifecycleProbes.bindings())).live,
  ).toBe(0);
  await page.reload();
  await expect(page.locator('output')).toHaveText('Ready');
  await page.evaluate(() =>
    window.mixedRenderer.configure(100, 'grouped', false),
  );
  await page.evaluate(() => window.mixedRenderer.editText('AB'));
  const live: number[] = [];
  for (let i = 0; i < 12; i++) {
    await page.evaluate(
      (value) => window.mixedRenderer.editOneText(0, value),
      ['XY', 'Ω中', 'AB'][i % 3],
    );
    if (i >= 3)
      live.push(
        (await page.evaluate(() => window.lifecycleProbes.bindings())).live,
      );
  }
  expect(new Set(live).size).toBe(1);
  await page.evaluate(() => window.mixedRenderer.removeTexts(1));
  const peerBindings = await page.evaluate(() =>
    window.lifecycleProbes.bindings(),
  );
  expect(peerBindings.live).toBeLessThanOrEqual(live.at(-1)!);
  const image = PNG.sync.read(await page.locator('canvas').screenshot());
  expect(
    pixelmatch(surviving.data, image.data, null, image.width, image.height, {
      threshold: 0.1,
    }),
  ).toBeLessThan(10);
  const exported = await page.evaluate(() => window.mixedRenderer.raster());
  const a = PNG.sync.read(Buffer.from(survivingExport.split(',')[1], 'base64'));
  const b = PNG.sync.read(Buffer.from(exported.split(',')[1], 'base64'));
  expect(
    pixelmatch(a.data, b.data, null, a.width, a.height, { threshold: 0.1 }),
  ).toBeLessThan(10);
  expect(
    (await page.evaluate(() => window.mixedRenderer.cameraAway(true))).visible,
  ).toBe(0);
  expect(
    (await page.evaluate(() => window.mixedRenderer.cameraAway(false))).visible,
  ).toBe(99);
  const reentered = PNG.sync.read(await page.locator('canvas').screenshot());
  expect(
    pixelmatch(image.data, reentered.data, null, image.width, image.height, {
      threshold: 0.1,
    }),
  ).toBeLessThan(10);
  const document = await page.evaluate(() =>
    window.mixedRenderer.documentSnapshot(),
  );
  await page.evaluate(() => window.mixedRenderer.destroy());
  expect(
    (await page.evaluate(() => window.lifecycleProbes.bindings())).live,
  ).toBe(0);
  await page.reload();
  await expect(page.locator('output')).toHaveText('Ready');
  expect(
    (
      await page.evaluate(
        (saved) => window.mixedRenderer.restoreDocument(saved),
        document,
      )
    ).visible,
  ).toBe(99);
  const reopened = PNG.sync.read(await page.locator('canvas').screenshot());
  expect(
    pixelmatch(image.data, reopened.data, null, image.width, image.height, {
      threshold: 0.1,
    }),
  ).toBeLessThan(10);
  expect(
    await page.evaluate(() => window.mixedRenderer.documentSnapshot()),
  ).toEqual(document);
  await page.evaluate(() => window.mixedRenderer.destroy());
  expect(
    (await page.evaluate(() => window.lifecycleProbes.bindings())).live,
  ).toBe(0);
  expect(
    (await page.evaluate(() => window.lifecycleProbes.resources())).every(
      (context) => Object.values(context.live).every((n) => n === 0),
    ),
  ).toBe(true);
  expect(errors).toEqual([]);
});
