import { startCameraTimeline } from './camera-timeline';
import { test, expect } from '@playwright/test';
import { execFileSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { installProbes } from '../__tests__/browser/fixtures/probes';
import {
  CAMERA_REPLAY_VERSION,
  fixedCameraTrace,
  replayStrokeNodes,
  sameReplayView,
} from '../__tests__/browser/fixtures/camera-replay';
import { cameraTraceHash, summarizeReplay } from './camera-replay-tools.mjs';
import type { PolylineLODHarness } from '../__tests__/browser/fixtures/polyline-lod';
declare global {
  interface Window {
    polylineLOD: PolylineLODHarness;
  }
}
test('fixed ECS 2400-stroke camera trace', async ({ browser }) => {
  const git = (...args: string[]) =>
    execFileSync('git', args, { encoding: 'utf8' }).trim();
  const trace = fixedCameraTrace('strokes'),
    viewport = { width: 1000, height: 760, dpr: 1 };
  const capture = {
    schema: CAMERA_REPLAY_VERSION,
    mode: process.env.CAMERA_TIMELINE_DIR
      ? 'camera-timeline-diagnostic'
      : undefined,
    workload: 'strokes',
    trace,
    viewport,
    traceHash: cameraTraceHash('strokes', trace, viewport),
    browser: browser.version(),
    node: process.version,
    source: {
      head: git('rev-parse', 'HEAD'),
      tree: git('rev-parse', 'HEAD^{tree}'),
      dirty: !!git('status', '--porcelain'),
    },
    results: [] as any[],
  };
  const directory = process.env.CAMERA_REPLAY_OUTPUT_DIR ?? '.test-results';
  mkdirSync(directory, { recursive: true });
  const save = () =>
    writeFileSync(
      join(directory, 'camera-replay-strokes.json'),
      JSON.stringify(capture, null, 2) + '\n',
    );
  for (const backend of ['ecs'] as const) {
    const page = await browser.newPage({ viewport, deviceScaleFactor: 1 });
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(e.message));
    let timeline: Awaited<ReturnType<typeof startCameraTimeline>>;
    try {
      await page.addInitScript(installProbes, { resourceStacks: false });
      await page.goto('/polyline-lod.html');
      await expect(page.locator('#status')).toHaveText('Ready');
      await page.evaluate(async (nodes) => {
        await window.polylineLOD.document(nodes);
        await window.polylineLOD.pathInstancing(true);
        await window.polylineLOD.zoom(0.13);
      }, replayStrokeNodes(2400));
      const document = await page.evaluate(() =>
        window.polylineLOD.replayDocument(),
      );
      const result = {
        backend,
        mode: 'scoped',
        rounds: [] as any[],
        documentSame: false,
        teardown: 'pending',
      };
      capture.results.push(result);
      timeline = await startCameraTimeline(page, backend);
      for (let index = 0; index < 2; index++) {
        const round = { index, steps: [] as any[] };
        result.rounds.push(round);
        for (const { id, ...view } of trace) {
          const step = await page.evaluate(
            (view) => window.polylineLOD.replayCamera(view),
            view,
          );
          expect(sameReplayView(step.frames.at(-1)!.view, view)).toBe(true);
          if (id === 'offscreen')
            expect(step.frames.at(-1)!.data.visible).toBe(0);
          if (id === 'overview' || id === 'reentry')
            expect(step.frames.at(-1)!.data.visible).toBe(2400);
          if (id.endsWith('idle'))
            expect(step.frames.at(-1)!.data.native.drawcalls).toBe(0);
          round.steps.push({ id, ...step });
          save();
        }
      }
      await timeline?.stop(
        result.rounds.flatMap((r) =>
          r.steps.flatMap((s) =>
            s.frames.map((f: any, j: number) => ({
              id: `${backend}/${r.index}/${s.id}/${j}`,
              startedAt: f.startedAt,
              completedAt: f.completedAt,
            })),
          ),
        ),
      );
      expect(
        await page.evaluate(() => window.polylineLOD.replayDocument()),
      ).toEqual(document);
      result.documentSame = true;
      await page.evaluate(() => window.polylineLOD.destroy());
      expect(await page.evaluate(() => window.lifecycleProbes.leaks())).toEqual(
        [],
      );
      expect(errors).toEqual([]);
      result.teardown = 'passed';
      save();
    } finally {
      await timeline?.abort();
      await page.close();
    }
  }
  if (!capture.mode) console.log(JSON.stringify(summarizeReplay(capture)));
});
