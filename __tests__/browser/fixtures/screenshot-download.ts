import {
  Canvas,
  Camera,
  InputPoint,
  Font,
  Screenshot,
  World,
  System,
  type Entity,
} from '@infinite-canvas-tutorial/ecs';
import { DownloadScreenshot } from '../../../packages/webcomponents/src/systems/DownloadScreenshot';
import { Event } from '../../../packages/webcomponents/src/event';

// Observe the real native URL registry. Do not replace the encoder or download.
const active = new Set<string>();
const creates: string[] = [],
  revokes: string[] = [];
const create = URL.createObjectURL,
  revoke = URL.revokeObjectURL;
URL.createObjectURL = function (blob) {
  const url = create.call(this, blob);
  creates.push(url);
  active.add(url);
  return url;
};
URL.revokeObjectURL = function (url) {
  revokes.push(url);
  active.delete(url);
  return revoke.call(this, url);
};

// This fixture exercises download transport, not renderer encoding.
const canvas = document.querySelector('canvas')!;
const context = canvas.getContext('2d')!;
context.fillStyle = '#2563eb';
context.fillRect(0, 0, canvas.width, canvas.height);
const png = canvas.toDataURL();
const svg =
  'data:image/svg+xml;charset=utf8,' +
  encodeURIComponent(
    '<svg xmlns="http://www.w3.org/2000/svg" width="48" height="32">' +
      '<rect width="48" height="32" fill="#2563eb"/></svg>',
  );
const requests: { dataURL: string; svg: string; download: boolean }[] = [];
class EmitScreenshots extends System {
  constructor() {
    super();
    this.query((q) => q.using(Screenshot).write);
    this.schedule((s) => s.before(DownloadScreenshot));
  }
  execute() {
    for (const request of requests.splice(0))
      this.createEntity(Screenshot, { canvas: target, ...request });
  }
}
const world = await World.create({
  defs: [
    Canvas,
    Camera,
    InputPoint,
    Font,
    Screenshot,
    EmitScreenshots,
    DownloadScreenshot,
  ],
  maxEntities: 128,
  maxLimboComponents: 128,
});
let target: Entity;
const element = document.createElement('div');
const notifications: { dataURL: string; svg: string }[] = [];
element.addEventListener(Event.SCREENSHOT_DOWNLOADED, (event) =>
  notifications.push(event.detail),
);
world.build((system) => {
  target = system.createEntity(Canvas, { api: { element } }).hold();
});
const harness = {
  png,
  svg,
  state: () => ({
    active: active.size,
    created: creates.length,
    revoked: revokes.length,
    notifications: notifications.length,
  }),
  async download(format: 'png' | 'svg' = 'png', download = true) {
    const dataURL = format === 'png' ? png : svg;
    requests.push({
      dataURL,
      svg: format === 'svg' ? svg : '',
      download,
    });
    await world.execute();
  },
  async dispose() {
    await world.terminate();
  },
};
Object.assign(window, { screenshotDownload: harness });
document.querySelector('output')!.textContent = 'Ready';
declare global {
  interface Window {
    screenshotDownload: typeof harness;
  }
}
