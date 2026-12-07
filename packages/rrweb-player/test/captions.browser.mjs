// Run against the built package: lifting a caption depends on real layout.
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { chromium, firefox, webkit } from 'playwright';
import { EventType } from '@rrweb/types';

const start = 1700000000000;
const events = [
  {
    type: EventType.Meta,
    timestamp: start,
    data: { href: 'https://example.com', width: 800, height: 400 },
  },
  {
    type: EventType.Annotation,
    timestamp: start + 2000,
    data: { type: 'caption', text: 'Click Save' },
  },
  {
    type: EventType.Annotation,
    timestamp: start + 2000,
    data: { type: 'timelineMarker', text: 'Click Save to create your project.' },
  },
  { type: EventType.Custom, timestamp: start + 10000, data: { tag: 'end', payload: {} } },
];

const page = (script, style, modules) => `<!doctype html><html><head>
<link rel="stylesheet" href="/${style}"></head>
<body><div id="target"></div><script type="module">
import Player from '/${script}';
new Player({
  target: document.getElementById('target'),
  props: { events: ${JSON.stringify(events)}, autoPlay: false${modules} },
}).goto(4000, false);
</script></body></html>`;

// The default build draws recorded markers with the markers module; the core
// build without modules draws the basic ones.
const builds = [
  {
    name: 'markers module',
    path: '/',
    html: page('rrweb-player.js', 'style.css', ''),
    marker: (tab) =>
      tab.getByRole('button', { name: /^Timeline marker: Click Save to create your project\./ }),
  },
  {
    name: 'basic markers',
    path: '/core',
    html: page('rrweb-player-core.js', 'style-core.css', ', modules: {}'),
    marker: (tab) => tab.locator('button.rr-custom-event[aria-haspopup="dialog"]'),
  },
];

const longText = 'Click Save to create your project. '.repeat(16).trimEnd();
const layoutHtml = `<!doctype html><html><head>
<link rel="stylesheet" href="/style.css"></head>
<body><div id="target"></div><script type="module">
import Player from '/rrweb-player.js';
const events = [
  { type: ${EventType.Meta}, timestamp: 0, data: { href: 'https://example.com', width: 800, height: 400 } },
  { type: ${EventType.Annotation}, timestamp: 2000, data: { type: 'caption', text: ${JSON.stringify(longText)} } },
  { type: ${EventType.Custom}, timestamp: 10000, data: { tag: 'end', payload: {} } },
];
window.layouts = async () => {
  const target = document.getElementById('target');
  const results = [];
  for (const [width, height, captionStyle] of [
    [320, 180],
    [390, 600, { fontSize: '32px', position: 'top-right' }],
    [800, 240, { fontSize: '32px' }],
    [800, 450, { fontSize: '32px' }],
  ]) {
    const player = new Player({
      target,
      props: { events, width, height, captionStyle, autoPlay: false },
    });
    player.goto(2000, false);
    await new Promise(requestAnimationFrame);
    const caption = target.querySelector('.rr-player__caption');
    const frame = target.querySelector('.rr-player__viewport').getBoundingClientRect();
    const bounds = caption.getBoundingClientRect();
    caption.scrollTop = caption.scrollHeight;
    results.push({
      fontSize: parseFloat(getComputedStyle(caption).fontSize),
      heightShare: bounds.height / frame.height,
      widthShare: bounds.width / frame.width,
      top: bounds.top - frame.top,
      text: caption.textContent,
      scrolls: caption.scrollTop > 0,
    });
    player.$destroy();
  }
  return results;
};
</script></body></html>`;

const routes = new Map([
  ...builds.map(({ path, html }) => [path, html]),
  ['/layout', layoutHtml],
]);
const server = createServer(async (request, response) => {
  const file = /^\/([\w.-]+\.(?:js|css))$/.exec(request.url)?.[1];
  response.setHeader(
    'Content-Type',
    file?.endsWith('.js') ? 'text/javascript' : file ? 'text/css' : 'text/html',
  );
  response.end(
    file ? await readFile(new URL(`../dist/${file}`, import.meta.url)) : routes.get(request.url),
  );
});
await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
const engines = { chromium, firefox, webkit };
const only = process.env.ENGINES?.split(',') ?? Object.keys(engines);
try {
  for (const name of only) {
    const browser = await engines[name].launch({ headless: true });
    try {
      await fitsSmallViewports(browser);
      for (const build of builds) await liftsCoveredCaption(browser, build);
      console.log(`${name}: passed`);
    } finally {
      await browser.close();
    }
  }
} finally {
  await new Promise((resolve) => server.close(resolve));
}

// Captions stay readable and scrollable in small replay viewports.
async function fitsSmallViewports(browser) {
  const tab = await browser.newPage({ viewport: { width: 1200, height: 800 } });
  try {
    await tab.goto(`http://127.0.0.1:${server.address().port}/layout`);
    await tab.waitForFunction(() => typeof window.layouts === 'function');
    const [small, narrow, short, desktop] = await tab.evaluate(() => window.layouts());
    // Engines round percentage sizes differently in the last decimals.
    const within = (share, limit) => share <= limit + 1e-6;
    for (const [name, layout] of Object.entries({ small, narrow, short })) {
      assert.ok(within(layout.heightShare, 0.33), `${name}: caption takes ${layout.heightShare} of the height`);
      assert.ok(within(layout.widthShare, 0.84), `${name}: caption takes ${layout.widthShare} of the width`);
      assert.equal(layout.text, longText, `${name}: caption text`);
      assert.ok(layout.scrolls, `${name}: caption scrolls`);
    }
    assert.equal(small.fontSize, 14);
    assert.equal(narrow.fontSize, 18);
    assert.equal(narrow.top, 8);
    assert.equal(short.fontSize, 18);
    assert.equal(desktop.fontSize, 32);
  } finally {
    await tab.close();
  }
}

// A bottom caption moves to the top while a marker panel covers it, and stays
// there until the caption changes.
async function liftsCoveredCaption(browser, { name, path, marker }) {
  const panel = (tab) => tab.locator('.rr-custom-event__timeline-marker-panel');
  const tab = await browser.newPage({ viewport: { width: 1200, height: 800 } });
  try {
    await tab.goto(`http://127.0.0.1:${server.address().port}${path}`);
    const caption = tab.locator('.rr-player__caption');
    await caption.waitFor();
    const top = () =>
      tab.evaluate(
        () =>
          document.querySelector('.rr-player__caption').getBoundingClientRect().top -
          document.querySelector('.rr-player__viewport').getBoundingClientRect().top,
      );
    const resting = await top();
    assert.ok(resting > 200, `${name}: caption rests at ${resting}px, expected the bottom`);
    await marker(tab).hover();
    await panel(tab).waitFor({ state: 'visible' });
    await tab.locator('.rr-player__caption--raised').waitFor();
    assert.equal(await top(), 24, `${name}: caption under an open panel`);
    await tab.keyboard.press('Escape');
    await panel(tab).waitFor({ state: 'hidden' });
    assert.equal(await top(), 24, `${name}: caption after the panel closes`);
  } finally {
    await tab.close();
  }
}
