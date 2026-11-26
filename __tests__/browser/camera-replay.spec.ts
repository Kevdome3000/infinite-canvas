import { expect } from '@playwright/test';
import { test } from '../isolated-webkit-test';
import { installProbes } from './fixtures/probes';
import { replayStrokeNodes, sameReplayView } from './fixtures/camera-replay';
import type { PolylineLODHarness } from './fixtures/polyline-lod';

declare global {
  interface Window {
    polylineLOD: PolylineLODHarness;
  }
}

for (const mode of ['fixed', 'transient', 'phases'] as const) {
  test(`ECS ${mode} camera replay preserves document, export and ownership`, async ({
    page,
  }) => {
    const errors: string[] = [];
    page.on('pageerror', (error) => errors.push(error.message));
    await page.addInitScript(installProbes, { resourceStacks: false });
    await page.goto(mode === 'phases' ? '/polyline-lod.html?cameraPhases=1' : '/polyline-lod.html');
    await expect(page.locator('#status')).toHaveText('Ready');
    await page.evaluate(async (nodes) => {
      await window.polylineLOD.document(nodes);
      await window.polylineLOD.pathInstancing(true);
    }, replayStrokeNodes(24));
    const document = await page.evaluate(() =>
      window.polylineLOD.replayDocument(),
    );
    const start = { x: 0, y: 0, zoom: 0.13 };
    const move = (view: typeof start) =>
      page.evaluate(
        ({ view, mode }) =>
          mode === 'transient'
            ? window.polylineLOD.navigateCamera(view)
            : window.polylineLOD.replayCamera(view),
        { view, mode },
      );
    await move(start);
    const raster = await page.evaluate(() => window.polylineLOD.export(false));
    const steps = [
      start,
      { x: 100000, y: 100000, zoom: 0.26 },
      { ...start, zoom: 0.52 },
      start,
    ];
    for (const [i, view] of steps.entries()) {
      const row = await move(view);
      const completed = row.frames.at(-1)!;
      if (mode === 'transient') expect(row.frames).toHaveLength(1);
      expect(sameReplayView(completed.view, view)).toBe(true);
      expect(completed.data.visibleIndices).toEqual(
        i === 1 ? [] : Array.from({ length: 24 }, (_, index) => index),
      );
      if (i === 0) expect(completed.data.native.drawcalls).toBe(0);
      for (const frame of row.frames) {
        expect(frame.startedAt + frame.elapsed).toBeCloseTo(frame.completedAt, 3);
        expect(frame.observedAt - frame.completedAt).toBeCloseTo(frame.observationMs, 3);
        if (mode === 'phases') {
          expect(frame.data.phaseDetail).toBe('camera');
          expect(frame.data.phases['native.draw']?.calls ?? 0).toBe(frame.data.native.drawcalls);
        }
      }
    }
    expect(await page.evaluate(() => window.polylineLOD.export(false))).toBe(
      raster,
    );
    expect(
      await page.evaluate(() => window.polylineLOD.replayDocument()),
    ).toEqual(document);
    await page.evaluate(() => window.polylineLOD.destroy());
    expect(await page.evaluate(() => window.lifecycleProbes.leaks())).toEqual(
      [],
    );
    expect(errors).toEqual([]);
  });
}
