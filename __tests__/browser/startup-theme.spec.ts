import { expect } from '@playwright/test';
import { test } from '../isolated-webkit-test';
import { installProbes } from './fixtures/probes';
import type {} from './fixtures/mixed-renderer';
import { PNG } from 'pngjs';
// Core is intentionally retired; preserve the complete supported ECS contract.
for (const backend of ['ecs'])
  for (const background of ['transparent', '#102030']) {
    test(`${backend} applies startup background ${background} before selection or navigation`, async ({
      page,
    }) => {
      const errors: string[] = [];
      page.on('pageerror', (error) => errors.push(error.message));
      await page.addInitScript(installProbes);
      await page.goto(
        `/mixed-renderer.html?backend=${backend}&startupBackground=${encodeURIComponent(
          background,
        )}`,
      );
      await expect(page.locator('output')).toHaveText('Ready');
      const startup = await page.evaluate(() => window.mixedRenderer.startupFrame());
      expect(startup.native.drawcalls).toBeGreaterThan(0);
      // Observe the first empty scene before configure, selection, or navigation
      // can cause an unrelated redraw and conceal a missing startup clear.
      const initial = PNG.sync.read(
        await page.locator('canvas').screenshot({ omitBackground: true }),
      );
      const expectedBackground =
        background === 'transparent' ? [0, 0, 0, 0] : [16, 32, 48, 255];
      const initialPixel =
        ((initial.height - 10) * initial.width + initial.width - 10) * 4;
      expect([...initial.data.slice(initialPixel, initialPixel + 4)]).toEqual(
        expectedBackground,
      );
      await page.evaluate(() =>
        window.mixedRenderer.configure(100, 'grouped', false),
      );
      const url = await page.evaluate(() => window.mixedRenderer.raster());
      const png = PNG.sync.read(Buffer.from(url.split(',')[1], 'base64'));
      const i = ((png.height - 10) * png.width + png.width - 10) * 4;
      expect([...png.data.slice(i, i + 4)]).toEqual(
        expectedBackground,
      );
      await page.evaluate(() => window.mixedRenderer.handMode());
      const idle = await page.evaluate(() =>
        window.mixedRenderer.measure('idle', 4, 5),
      );
      expect(idle.nonemptyFrames).toBe(0);
      const later = PNG.sync.read(
        Buffer.from(
          (await page.evaluate(() => window.mixedRenderer.raster())).split(
            ',',
          )[1],
          'base64',
        ),
      );
      expect(png.data.equals(later.data)).toBe(true);
      await page.evaluate(() => window.mixedRenderer.destroy());
      expect(errors).toEqual([]);
    });
  }
