// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { tick } from 'svelte';
import { EventType, IncrementalSource } from '@rrweb/types';
import type { eventWithTime } from '@rrweb/types';
import Player from '../src/Player.svelte';
import type { ToolbarAction } from '../src/features';

const start = 1700000000000;
const recording = (): eventWithTime[] => [
  {
    type: EventType.Meta,
    timestamp: start,
    data: { href: 'https://example.com', width: 800, height: 400 },
  },
  {
    type: EventType.IncrementalSnapshot,
    timestamp: start + 10000,
    data: {
      source: IncrementalSource.Mutation,
      texts: [],
      attributes: [],
      removes: [],
      adds: [],
    },
  },
];

function shareIcon({ document }: { document: Document }) {
  return document.createElementNS('http://www.w3.org/2000/svg', 'svg');
}

function share(overrides: Partial<ToolbarAction> = {}): ToolbarAction {
  return {
    id: 'share',
    label: 'Share this replay',
    icon: shareIcon,
    onActivate: vi.fn(),
    ...overrides,
  };
}

let player: Player | undefined;
let target: HTMLDivElement;

async function mount(
  actions: ToolbarAction[],
  features: Record<string, unknown> = { toolbar: true },
  extra: Record<string, unknown> = {},
) {
  target = document.createElement('div');
  document.body.append(target);
  player = new Player({
    target,
    props: {
      events: recording(),
      autoPlay: false,
      skipInactive: false,
      features,
      actions,
      ...extra,
    },
  });
  await tick();
  return player;
}

const actionButton = () =>
  target.querySelector<HTMLButtonElement>('button[data-rr-action="share"]');

afterEach(() => {
  player?.$destroy();
  target?.remove();
  vi.unstubAllGlobals();
});

describe('toolbar actions', () => {
  it('puts the action before fullscreen and anchors the host on its button', async () => {
    const action = share();
    await mount([action]);

    const button = actionButton()!;
    expect(button.getAttribute('aria-label')).toBe('Share this replay');
    expect(button.getAttribute('title')).toBe('Share this replay');
    expect(button.getAttribute('aria-haspopup')).toBe('dialog');
    expect(button.getAttribute('aria-expanded')).toBe('false');
    expect(button.classList.contains('rr-toolbar__control')).toBe(true);
    const svg = button.querySelector('svg')!;
    expect(svg.getAttribute('aria-hidden')).toBe('true');
    expect(svg.getAttribute('focusable')).toBe('false');
    expect(button.nextElementSibling?.getAttribute('aria-label')).toBe(
      'Fullscreen',
    );

    button.click();
    expect(action.onActivate).toHaveBeenCalledExactlyOnceWith(button);
  });

  it('mirrors the expanded state the host sets', async () => {
    const player = await mount([share()]);
    expect(actionButton()!.getAttribute('aria-expanded')).toBe('false');
    expect(actionButton()!.classList.contains('active')).toBe(false);

    player.$set({ actions: [share({ expanded: true })] });
    await tick();
    expect(actionButton()!.getAttribute('aria-expanded')).toBe('true');
    expect(actionButton()!.classList.contains('active')).toBe(true);
  });

  it('keeps the row for the actions when every built-in control is hidden', async () => {
    await mount(
      [share()],
      { toolbar: true },
      {
        controls: {
          play: false,
          jump: false,
          time: false,
          speed: false,
          settings: false,
          download: false,
          fullscreen: false,
        },
      },
    );
    const button = actionButton()!;
    expect(button).not.toBeNull();
    expect(button.closest('.rr-toolbar')).not.toBeNull();
    expect(
      target
        .querySelector('.rr-controller')
        ?.classList.contains('rr-controller--toolbar'),
    ).toBe(true);
  });

  it('adds nothing to the classic controls', async () => {
    await mount([share()], {});
    expect(actionButton()).toBeNull();
  });

  it('folds into the More menu and anchors the host on its trigger', async () => {
    const observers: ResizeObserverCallback[] = [];
    vi.stubGlobal(
      'ResizeObserver',
      class {
        constructor(callback: ResizeObserverCallback) {
          observers.push(callback);
        }
        observe() {}
        disconnect() {}
      },
    );
    const action = share();
    await mount([action]);

    const toolbar = target.querySelector<HTMLElement>('.rr-toolbar')!;
    Object.defineProperties(toolbar, {
      clientWidth: { value: 200 },
      scrollWidth: { value: 600 },
    });
    observers.forEach((callback) => callback([], {} as ResizeObserver));
    await new Promise((resolve) => requestAnimationFrame(resolve));
    await tick();

    const inline = actionButton()!;
    expect(inline.hasAttribute('data-rr-overflowed')).toBe(true);
    expect(inline.getAttribute('aria-hidden')).toBe('true');
    expect(inline.tabIndex).toBe(-1);

    const more = target.querySelector<HTMLButtonElement>(
      'button[data-rr-panel="more"]',
    )!;
    more.click();
    await tick();
    const item = target.querySelector<HTMLButtonElement>(
      'button[data-rr-overflow-action="share"]',
    )!;
    expect(item.textContent?.trim()).toBe('Share this replay');
    expect(item.querySelector('svg')).not.toBeNull();

    item.click();
    await tick();
    expect(action.onActivate).toHaveBeenCalledExactlyOnceWith(more);
    expect(
      target.querySelector('button[data-rr-overflow-action="share"]'),
    ).toBeNull();
  });
});
