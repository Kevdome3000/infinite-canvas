import { createCanvas } from 'canvas';
import { type Buffer } from '../../packages/device-api/src';
import { Text, ComputedTextMetrics, type Entity } from '../../packages/ecs/src';
import { SDFText } from '../../packages/ecs/src/drawcalls/SDFText';
import { DOMAdapter, BrowserAdapter } from '../../packages/ecs/src/environment';
import { TinySDF } from '../../packages/ecs/src/utils/glyph/tiny-sdf';
import { fakeMeshGPU } from './helpers/mesh-gpu';

it('bounds live bindings during three-state glyph edits and retires them before the device', () => {
  const adapter = DOMAdapter.get();
  const documentBefore = Object.getOwnPropertyDescriptor(
    globalThis,
    'document',
  );
  Object.defineProperty(globalThis, 'document', {
    configurable: true,
    value: { fonts: { forEach: () => {} } },
  });
  DOMAdapter.set(BrowserAdapter);
  const canvasFactory = jest
    .spyOn(BrowserAdapter, 'createCanvas')
    .mockImplementation(
      (w, h) => createCanvas(w!, h!) as unknown as HTMLCanvasElement,
    );
  const raster = jest
    .spyOn(TinySDF.prototype, 'draw')
    .mockImplementation(() => ({
      data: new Uint8ClampedArray([10, 20, 30, 255]),
      width: 1,
      height: 1,
      glyphWidth: 4,
      glyphHeight: 4,
      glyphLeft: 0,
      glyphTop: 4,
      glyphAdvance: 8,
    }));
  const gpu = fakeMeshGPU();
  Object.assign(gpu.device, {
    queryVendorInfo: () => ({ platformString: 'WebGL2' }),
    setResourceName: jest.fn(),
  });
  let textureId = 10000;
  const allocateTexture = gpu.createTexture.getMockImplementation()!;
  gpu.createTexture.mockImplementation(() =>
    Object.assign(allocateTexture(), { id: textureId++ }),
  );
  const value = {
    content: 'AB',
    fontFamily: 'sans-serif',
    fontWeight: 400,
    fontStyle: 'normal',
    fontSize: 24,
    esdt: false,
    textAlign: 'left',
    letterSpacing: 0,
  };
  const metrics = {
    bidiChars: 'AB',
    lines: ['AB'],
    lineHeight: 24,
    width: 16,
    fontMetrics: { fontSize: 24, fontBoundingBoxAscent: 18 },
  };
  const components = new Map<unknown, unknown>([
    [Text, value],
    [ComputedTextMetrics, metrics],
  ]);
  const entity = {
    has: (type: unknown) => components.has(type),
    read: (type: unknown) => components.get(type),
  } as Entity;
  const draw = new SDFText(
    gpu.device,
    null,
    gpu.renderCache,
    null,
    false,
    0,
    null,
  );
  draw.shapes = [entity];
  const peer = new SDFText(
    gpu.device,
    null,
    gpu.renderCache,
    null,
    false,
    1,
    null,
  );
  const peerValue = { ...value };
  const peerMetrics = { ...metrics, lines: [...metrics.lines] };
  peer.shapes = [
    {
      has: (type: unknown) => components.has(type),
      read: (type: unknown) => (type === Text ? peerValue : peerMetrics),
    } as Entity,
  ];
  const frameUniforms = gpu.device.createBuffer({
    viewOrSize: 192,
  } as any) as Buffer;
  try {
    peer.createGeometry();
    peer.createMaterial('', frameUniforms);
    const peerBinding = gpu.bindings[0];
    const peerTexture = peerBinding.samplerBindings[0].texture;
    const liveBindings: number[] = [];
    for (let i = 0; i < 12; i++) {
      value.content =
        metrics.bidiChars =
        metrics.lines[0] =
          ['AB', 'XY', 'Ω中'][i % 3];
      draw.createGeometry();
      if (i === 3) {
        const retained = gpu.bindings.filter(
          (binding) => binding.destroy.mock.calls.length === 0,
        );
        gpu.mocks.createBindings.mockImplementationOnce(() => {
          throw new Error('Binding allocation failed');
        });
        expect(() => draw.createMaterial('', frameUniforms)).toThrow(
          'Binding allocation failed',
        );
        expect(
          gpu.bindings.filter(
            (binding) => binding.destroy.mock.calls.length === 0,
          ),
        ).toEqual(retained);
      }
      draw.createMaterial('', frameUniforms);
      liveBindings.push(
        gpu.bindings.filter(
          (binding) => binding.destroy.mock.calls.length === 0,
        ).length,
      );
      // Rebuilding unchanged material must keep its usable cached binding alive.
      draw.createMaterial('', frameUniforms);
      liveBindings.push(
        gpu.bindings.filter(
          (binding) => binding.destroy.mock.calls.length === 0,
        ).length,
      );
    }
    draw.destroy();
    const retainedAfterDelete = gpu.bindings.filter(
      (binding) => binding.destroy.mock.calls.length === 0,
    );
    expect(peerTexture.destroy as jest.Mock).not.toHaveBeenCalled();
    expect(liveBindings).toEqual(Array(24).fill(2));
    expect(retainedAfterDelete).toEqual([peerBinding]);
    peer.createMaterial('', frameUniforms);
    expect(
      gpu.bindings.filter((binding) => binding.destroy.mock.calls.length === 0),
    ).toEqual([peerBinding]);
    peer.destroy();
    expect(
      gpu.bindings.every((binding) => binding.destroy.mock.calls.length === 1),
    ).toBe(true);
    expect(
      gpu.textures.every((texture) => texture.destroy.mock.calls.length === 1),
    ).toBe(true);
    expect(gpu.mocks.destroy).not.toHaveBeenCalled();
  } finally {
    gpu.scope.dispose();
    raster.mockRestore();
    canvasFactory.mockRestore();
    DOMAdapter.set(adapter);
    if (documentBefore)
      Object.defineProperty(globalThis, 'document', documentBefore);
    else delete (globalThis as any).document;
  }
});
