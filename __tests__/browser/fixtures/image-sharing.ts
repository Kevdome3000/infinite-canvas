import * as ECS from '@infinite-canvas-tutorial/ecs';
import { Format, TextureUsage } from '../../../packages/device-api/src';
import { ImageTexturePool as ECSPool } from '../../../packages/ecs/src/utils/image-texture-pool';
import { mixedFrameProbe } from './mixed-frame-probe';
import { settleECSFrames } from './ecs-frames';
import { setFillLayerDecodedBitmapForUrl } from '../../../packages/ecs/src/utils/fill-layer-image-url-raster';
// The fork consumes ECS; the retired Core engine is not an executable backend.
const backend = 'ecs';
const requestedBackend = new URLSearchParams(location.search).get('backend');
if (requestedBackend && requestedBackend !== backend)
  throw new Error('Unsupported renderer: Core is retired in the Tolaria fork.');
const batchingFixture = new URLSearchParams(location.search).has('batching');
const privateImages = new URLSearchParams(location.search).has('private');
const restore: (() => void)[] = [];
const originalAcquire = ECSPool.prototype.acquire;
for (const Pool of [ECSPool]) {
  const original = Pool.prototype.acquire;
  Pool.prototype.acquire = function (
    device,
    source,
    key,
    create,
    share = true,
  ) {
    return original.call(
      this,
      device,
      source,
      key,
      create,
      share && !privateImages,
    );
  };
  restore.push(() => {
    Pool.prototype.acquire = original;
  });
}
const canvas = document.querySelector<HTMLCanvasElement>('#actual')!;
const originalContext = canvas.getContext;
const probe = mixedFrameProbe(canvas);
const sources: HTMLCanvasElement[] = [],
  bitmaps: ImageBitmap[] = [],
  urls: string[] = [];
const palette = [
  ['#d62950', '#fff'],
  ['#239a5e', '#67b8e8'],
];
if (batchingFixture)
  for (let i = 2; i < 9; i++)
    palette.push([
      'hsl(' + i * 39 + ' 75% 42%)',
      'hsl(' + i * 27 + ' 55% 75%)',
    ]);
for (const colors of palette) {
  const source = document.createElement('canvas');
  source.width = 64;
  source.height = 48;
  const ctx = source.getContext('2d')!;
  ctx.fillStyle = colors[0];
  ctx.fillRect(0, 0, 64, 48);
  ctx.fillStyle = colors[1];
  ctx.fillRect(0, 0, 23, 31);
  ctx.clearRect(43, 29, 21, 19);
  sources.push(source);
  // Match the workflow's decoded PNG snapshots, rather than transferring a
  // canvas-backed GPU image between Canvas 2D and WebGL contexts.
  const blob = await new Promise<Blob>((resolve, reject) =>
    source.toBlob(
      (value) =>
        value ? resolve(value) : reject(new Error('PNG encode failed')),
      'image/png',
    ),
  );
  const url = URL.createObjectURL(blob);
  urls.push(url);
  bitmaps.push((await ECS.DOMAdapter.get().createImage(url)) as ImageBitmap);
}
urls.forEach((url, i) => setFillLayerDecodedBitmapForUrl(url, bitmaps[i]));
let app: ECS.App | undefined, api: ECS.API | undefined;
let ids: string[] = [];
let originalWorldExecute: unknown;
let external: any,
  externalDestroyed = 0;
let disposed = false;
let pipeline: ECS.MeshPipeline;
let migration:
  | {
      primary: ECS.Entity;
      secondary: ECS.Entity;
    }
  | undefined;
let baseline: ReturnType<typeof window.lifecycleProbes.resources> = [];
{
  class ProbeImages extends ECS.System {
    pipeline = this.attach(ECS.MeshPipeline);
    initialize() {
      pipeline = this.pipeline;
    }
  }
  class Bootstrap extends ECS.System {
    access = this.query((q) => q.usingAll.write);
    initialize() {
      api = new ECS.API(
        new ECS.DefaultStateManagement(),
        new ECS.Commands(this),
      );
      api.createCanvas({
        element: canvas,
        width: 1000,
        height: 720,
        devicePixelRatio: 1,
      });
      api.createCamera({ zoom: 1 });
      api.setAppState({
        penbarSelected: ECS.Pen.SELECT,
        checkboardStyle: ECS.CheckboardStyle.NONE,
        theme: {
          mode: ECS.ThemeMode.LIGHT,
          colors: { light: { background: '#ffffff' } },
        },
      });
    }
  }
  app = new ECS.App({ maxEntities: 16384 }).addPlugins(
    ...ECS.DefaultPlugins,
    () => {
      ECS.system(ECS.PreStartUp)(Bootstrap);
      ECS.system((s) => s.inAnyOrderWith(s.allSystems))(ProbeImages);
      ECS.system((s) => s.inAnyOrderWith(s.allSystems))(Bootstrap);
    },
  );
  await app.run();
  originalWorldExecute = app.world.execute;
  await new Promise<void>((resolve, reject) => {
    const end = performance.now() + 15000;
    const poll = () => {
      if (api!.getCanvas().has(ECS.GPUResource)) resolve();
      else if (performance.now() > end)
        reject(new Error('GPU startup timeout'));
      else api!.runAtNextTick(poll);
    };
    api!.runAtNextTick(poll);
  });
}
async function settle() {
  await settleECSFrames(api!, 3);
}
function state() {
  return {
    backend,
    count: ids.length,
    sourceTypes: bitmaps.map((bitmap) => bitmap.constructor.name),
    visible: api!
      .getNodes()
      .filter((n) => ids.includes(n.id) && !api!.getEntity(n).has(ECS.Culled))
      .length,
    resources: window.lifecycleProbes.resources(),
    allocatedBufferBytes: probe.allocatedBufferBytes(),
    webglError: probe.webglError(),
  };
}
async function configure(count = 12, batchable = false, variants = 2) {
  if (ids.length)
    await api!.edit((e) => e.deleteNodesById(ids), { capture: 'NEVER' });
  ids = Array.from({ length: count }, (_, i) => `image-${i}`);
  for (let start = 0; start < count; start += 128) {
    const nodes = ids.slice(start, start + 128).map((id, j) => {
      const i = start + j;
      return {
        id,
        type: 'rect' as const,
        x: 8 + (i % 38) * 26,
        y: 8 + Math.floor(i / 38) * 26,
        width: 24,
        height: 22,
        zIndex: i,
        fills: [{ type: 'image' as const, value: urls[i % variants] }],
      };
    });
    await api!.edit(
      (e) => {
        e.updateNodes(nodes);
        if (batchable)
          for (const node of nodes)
            e.getEntity(node).write(ECS.Renderable).batchable = true;
      },
      { capture: 'NEVER' },
    );
  }
  await settle();
  return state();
}
export type ImagePatch = {
  image?: number | 'mutable' | 'external';
  width?: number;
  opacity?: number;
  objectFit?: 'fill' | 'contain' | 'cover';
  filter?: string;
};
async function edit(index: number, patch: ImagePatch) {
  const id = ids[index];
  if (!id) throw new Error('missing image');
  await api!.edit((e) => {
    const node = e.getNodeById(id);
    const update: Record<string, unknown> = {};
    if (typeof patch.image === 'number')
      update.fills = [{ type: 'image', value: urls[patch.image] }];
    if (patch.image === 'external') update.fills = [];
    if (patch.width !== undefined) update.width = patch.width;
    if (patch.opacity !== undefined) update.opacity = patch.opacity;
    if (patch.filter !== undefined) update.filter = patch.filter;
    if (patch.objectFit)
      update.fills = [
        {
          ...(node as ECS.RectSerializedNode).fills[0],
          objectFit: patch.objectFit,
        },
      ];
    e.updateNode(node, update);
    if (patch.image === 'external')
      e.getEntity(node).add(ECS.FillTexture, { value: external });
  });
  await settle();
  return state();
}
async function remove(index: number) {
  const id = ids[index];
  await api!.edit((e) => e.deleteNodesById([id]));
  ids = ids.filter((x) => x !== id);
  await settle();
  return state();
}
async function view(x: number, zoom = 1) {
  await api!.edit((e) => e.setAppState({ cameraX: x, cameraZoom: zoom }), {
    capture: 'NEVER',
  });
  await settle();
  return state();
}
function readScreenPixels() {
  const gl = canvas.getContext('webgl2') ?? canvas.getContext('webgl');
  if (!gl || gl.isContextLost()) throw new Error('screen context lost');
  const width = gl.drawingBufferWidth;
  const height = gl.drawingBufferHeight;
  const pixels = new Uint8Array(width * height * 4);
  const gl2 = gl instanceof WebGL2RenderingContext ? gl : undefined;
  const target = gl2 ? gl2.READ_FRAMEBUFFER : gl.FRAMEBUFFER;
  const binding = gl.getParameter(
    gl2 ? gl2.READ_FRAMEBUFFER_BINDING : gl.FRAMEBUFFER_BINDING,
  );
  const packBuffer = gl2?.getParameter(gl2.PIXEL_PACK_BUFFER_BINDING);
  try {
    gl.bindFramebuffer(target, null);
    gl2?.bindBuffer(gl2.PIXEL_PACK_BUFFER, null);
    gl.readPixels(0, 0, width, height, gl.RGBA, gl.UNSIGNED_BYTE, pixels);
    const error = gl.getError();
    if (error !== gl.NO_ERROR)
      throw new Error(`screen readPixels error ${error}`);
  } finally {
    gl.bindFramebuffer(target, binding);
    if (gl2) gl2.bindBuffer(gl2.PIXEL_PACK_BUFFER, packBuffer);
  }
  // Native WebGL rows start at the bottom. Serialize top-down RGBA without
  // involving the browser's Canvas 2D/PNG capture path; exports still use PNG.
  const topDown = new Uint8Array(pixels.length);
  const stride = width * 4;
  for (let row = 0; row < height; row++)
    topDown.set(
      pixels.subarray(row * stride, (row + 1) * stride),
      (height - row - 1) * stride,
    );
  let binary = '';
  for (let i = 0; i < topDown.length; i += 0x8000)
    binary += String.fromCharCode(...topDown.subarray(i, i + 0x8000));
  return {
    width,
    height,
    rgba: btoa(binary),
  };
}
function completedFrame<T>(read: () => T | undefined): Promise<T> {
  const world = app!.world;
  const original = world.execute;
  return new Promise<T>((resolve, reject) => {
    let done = false;
    let dispose = () => {};
    let timer: ReturnType<typeof setTimeout>;
    let wrapped: typeof original;
    const finish = (error?: unknown, value?: T) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      dispose();
      if (world.execute === wrapped) world.execute = original;
      if (error !== undefined) reject(error);
      else resolve(value!);
    };
    wrapped = async (...args: Parameters<typeof original>) => {
      try {
        await original.apply(world, args);
      } catch (error) {
        finish(error);
        throw error;
      }
      if (done) return;
      try {
        const value = read();
        if (value !== undefined) finish(undefined, value);
      } catch (error) {
        finish(error);
      }
    };
    timer = setTimeout(
      () => finish(new Error('completed frame timeout')),
      15000,
    );
    world.execute = wrapped;
    dispose = api!.onDestroy(() =>
      finish(new Error('canvas destroyed before frame')),
    );
  });
}
async function raster(partial = false) {
  const owner = api!.getCanvas();
  let dataURL: string | undefined;
  const result = completedFrame(() => {
    if (owner.has(ECS.Screenshot)) dataURL = owner.read(ECS.Screenshot).dataURL;
    // Screenshot is a one-frame trigger. Wait for its request to retire before
    // returning so the next export cannot be removed by this one's coroutine.
    return dataURL &&
      !owner.has(ECS.Screenshot) &&
      !owner.has(ECS.RasterScreenshotRequest)
      ? dataURL
      : undefined;
  });
  api!.runAtNextTick(() => {
    if (owner.has(ECS.Screenshot)) owner.remove(ECS.Screenshot);
    api!.export({
      format: ECS.ExportFormat.PNG,
      download: false,
      nodes: partial ? [api!.getNodeById(ids[1])] : [],
    });
  });
  return result;
}
async function measure(samples = 30, warmup = 15) {
  const times: number[] = [];
  const native: ReturnType<typeof probe.snapshot>[] = [];
  {
    const execute = app!.world.execute;
    let pending: Promise<void> | undefined;
    app!.world.execute = (...args: Parameters<typeof execute>) => {
      pending = (async () => {
        probe.reset();
        const start = performance.now();
        await execute.apply(app!.world, args);
        times.push(performance.now() - start);
        native.push(probe.snapshot());
      })();
      return pending;
    };
    try {
      for (let i = 0; i < samples + warmup; i++)
        await api!.edit((e) => e.setAppState({ cameraX: i % 2 ? 0.25 : 0 }), {
          capture: 'NEVER',
        });
    } finally {
      app!.world.execute = execute;
      await pending;
    }
  }
  return {
    samples: times.slice(warmup),
    native: native.slice(warmup),
    state: state(),
  };
}
async function makeExternal() {
  const device = api!.getCanvas().read(ECS.GPUResource).device;
  external = device.createTexture({
    format: Format.U8_RGBA_NORM,
    width: 64,
    height: 48,
    usage: TextureUsage.SAMPLED,
  } as any);
  external.setImageData([bitmaps[1]]);
  const destroy = external.destroy.bind(external);
  external.destroy = () => {
    externalDestroyed++;
    destroy();
  };
}
async function dispose() {
  if (disposed) return;
  disposed = true;
  const frameObserversRestored =
    !app || app.world.execute === originalWorldExecute;
  await app!.exit();
  const borrowedDestroyed = externalDestroyed;
  if (external) external.destroy();
  probe.dispose();
  restore.forEach((f) => f());
  bitmaps.forEach((b) => b.close());
  urls.forEach((u) => URL.revokeObjectURL(u));
  return {
    borrowedDestroyed,
    baseline,
    remaining: window.lifecycleProbes.resources(),
    restored:
      frameObserversRestored &&
      ECSPool.prototype.acquire === originalAcquire &&
      canvas.getContext === originalContext,
  };
}
const harness = {
  ordered(_value: boolean) {
    // ECS already preserves its ordinary draw order in this paired control.
  },
  async overlap(barrier = false) {
    await configure(3, true, 3);
    await api!.edit(
      (e) => {
        ids.forEach((id, i) =>
          e.updateNode(e.getNodeById(id), {
            x: 80 + i * 5,
            y: 80 + i * 4,
            width: 100,
            height: 80,
            opacity: 0.6,
            zIndex: i * 2,
          }),
        );
        if (barrier) {
          e.updateNodes([
            {
              id: 'barrier',
              type: 'rect',
              x: 95,
              y: 90,
              width: 45,
              height: 35,
              fills: [{ type: 'solid', value: '#facc15' }],
              opacity: 0.6,
              zIndex: 1,
            },
          ]);
          ids.push('barrier');
        }
      },
      { capture: 'NEVER' },
    );
    await settle();
  },
  interaction: () =>
    api
      ? {
          selected: api.getEntity(api.getNodeById(ids[0])).has(ECS.Selected),
          highlighted: api
            .getEntity(api.getNodeById(ids[0]))
            .has(ECS.Highlighted),
        }
      : undefined,
  async moveCamera(back: boolean) {
    if (!api) return [];
    await api.edit(
      (e) => {
        const entity = e.getEntity(e.getNodeById(ids[0]));
        if (!migration)
          migration = {
            primary: entity.read(ECS.Children).parent.hold(),
            secondary: e.createCamera({ zoom: 1, x: 0, y: 0 }),
          };
        entity.write(ECS.Children).parent = back
          ? migration.primary
          : migration.secondary;
        entity.write(ECS.Transform).rotation = entity.read(
          ECS.Transform,
        ).rotation;
      },
      { capture: 'NEVER' },
    );
    await settle();
    return [...pipeline.renderers.values()].map((r) =>
      r.batchManager
        .buildFlushSegments()
        .flatMap((s) => s.drawcalls)
        .flatMap((d) => d.shapes)
        .map((s) => api!.getNodeByEntity(s)?.id)
        .filter(Boolean),
    );
  },
  async batching(enabled: boolean) {
    api!.setImageBatchingEnabled(enabled);
    await settle();
  },
  async style(index: number, patch: Record<string, unknown>) {
    await api!.edit((e) => e.updateNode(e.getNodeById(ids[index]), patch));
    await settle();
  },
  async removeDuringView(index: number) {
    await api!.edit((e) => {
      e.setAppState({ cameraZoom: 0.5 });
      e.deleteNodesById([ids[index]]);
    });
    ids.splice(index, 1);
    await settle();
  },
  configure,
  edit,
  remove,
  view,
  state,
  raster,
  // Read live pixels separately from renderer export. Core does not preserve
  // its drawing buffer: request an unchanged camera projection and capture in
  // the same task as render, without marking material/instance rows dirty.
  async screen() {
    // MeshPipeline renders on demand. Request an unchanged computed camera
    // write, then require actual main-context GPU work before reading pixels.
    const before = probe.snapshot().drawcalls;
    const nativeProbe = !!canvas.getContext('webgl2');
    const capture = completedFrame(() => {
      const drawcalls = probe.snapshot().drawcalls - before;
      return !nativeProbe || drawcalls > 0
        ? { ...readScreenPixels(), drawcalls }
        : undefined;
    });
    await api!.edit(
      (editor) => {
        editor.getCamera().write(ECS.ComputedCamera);
      },
      { capture: 'NEVER' },
    );
    return capture;
  },
  measure,
  makeExternal,
  dispose,
  pick: (x: number, y: number) =>
    api!
      .elementsFromPoint({ x, y })
      .map((entity) => api!.getNodeByEntity(entity)?.id),
  async history(action: 'undo' | 'redo') {
    if (api) {
      api[action]();
      await settle();
    }
    return state();
  },
  async mutate() {
    const ctx = sources[0].getContext('2d')!;
    ctx.fillStyle = 'blue';
    ctx.fillRect(0, 0, 64, 48);
    await settle();
  },
  document: () =>
    api!
      .getNodes()
      .filter((n) => ids.includes(n.id))
      .map((n) => ({
        id: n.id,
        x: n.x,
        y: n.y,
        width: n.width,
        opacity: (n as ECS.RectSerializedNode).opacity ?? 1,
      })),
};
window.imageSharing = harness;
document.querySelector('#status')!.textContent = 'Ready';
declare global {
  interface Window {
    imageSharing: typeof harness;
  }
}
