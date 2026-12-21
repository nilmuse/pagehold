# pagehold

A minimal, CSS-first scroll-lock library for modern browsers. It keeps scrolling native while preventing unwanted background scrolling.

Designed for dialogs, drawers and page transitions, it supports independent lock owners and has no runtime dependencies.

An alternative to body-scroll-lock that does not fix the body or emulate scrolling.

[![npm](https://img.shields.io/npm/v/pagehold.svg?colorB=brightgreen)](https://www.npmjs.com/package/pagehold)
[![NPM Downloads](https://img.shields.io/npm/dm/pagehold.svg?style=flat)](https://www.npmjs.com/package/pagehold)

## Installation

```bash
npm install pagehold
```

## Quick start

Add the lock controls and a scrollable drawer:

```html
<button id="lock-page" type="button">Lock page</button>
<button id="unlock-page" type="button">Unlock page</button>

<section id="drawer">
  <p>Your scrollable content</p>
</section>
```

Make the allowed area scrollable and use `overscroll-behavior: contain` to prevent scroll chaining.

```css
html {
  scrollbar-gutter: stable;
}

body {
  min-height: 160vh;
}

#drawer {
  max-height: 50vh;
  overflow: auto;
  overscroll-behavior: contain;
}

#drawer p {
  min-height: 100vh;
}
```

The example heights ensure that both the page and the drawer can scroll. Pagehold does not set the size or appearance of the drawer.

With a bundler that resolves npm imports, run this code on the client once the markup is in the DOM:

```js
import { createScrollLock } from 'pagehold';

const scrollLock = createScrollLock(document);
const drawer = document.getElementById('drawer');
const lockButton = document.getElementById('lock-page');
const unlockButton = document.getElementById('unlock-page');

if (!drawer || !lockButton || !unlockButton) {
  throw new Error('Missing scroll lock controls or drawer');
}

lockButton.addEventListener('click', () => scrollLock.lock(drawer, drawer));
unlockButton.addEventListener('click', () => scrollLock.unlock(drawer));
```

Click **Lock page** to prevent background scrolling while keeping the drawer scrollable. Click **Unlock page** to restore normal scrolling.

To lock the page without allowing a scrollable area, omit the second argument.

## API

### `createScrollLock(document)`

```ts
function createScrollLock(document: Document): ScrollLock;

interface ScrollLock {
  readonly isLocked: boolean;

  lock(owner: object, area?: HTMLElement | null): void;
  unlock(owner: object): void;
  dispose(): void;
}
```

`createScrollLock(document)` returns a `ScrollLock` controller. It requires a browser HTML document with a document element and throws `TypeError` for invalid documents. The package also exports the `ScrollLock` type.

- `isLocked` — whether any owners hold a lock.
- `lock()` — adds or updates an owner's restriction.
- `unlock()` — removes an owner's restriction. Does nothing if the owner holds no lock.
- `dispose()` — releases all locks and permanently closes the controller. It is safe to call more than once; subsequent `lock()` calls throw.

Owners must be objects or functions and are compared by identity. Omitting `area` or passing `null` prevents scrolling through the controller's event filters.

An area must be an HTML element connected to the controller's document, from the same realm and outside any shadow tree. Neither `html` nor `body` may be used as an area. Invalid arguments throw `TypeError` without changing existing restrictions.

A detached area stops allowing scrolling until it is reconnected to the original document.

Use one active controller per document.

Imports are safe during SSR. Create the controller on the client.

### `lockPageScroll()`

```ts
function lockPageScroll(): () => void;
```

This legacy helper is retained for compatibility with earlier versions. It sets `overflow: hidden !important` on the root element of the global document and returns a function that restores the previous inline `overflow-x` and `overflow-y` values and priorities.

Call it on the client. Unlike `createScrollLock()`, it does not track owners, accept allowed areas, filter input events or set `overscroll-behavior`. For nested calls, call the returned restore functions in reverse order. Do not mix it with an active controller on the same document. For new code, use `createScrollLock()`.

## Multiple owners

Each owner can restrict scrolling independently. This example continues the quick start with the page unlocked.

```js
const drawerOwner = {};
const transitionOwner = {};

scrollLock.lock(drawerOwner, drawer);
scrollLock.lock(transitionOwner);

// The transition ends; scrolling inside the drawer is allowed again.
scrollLock.unlock(transitionOwner);

// The drawer closes; scrolling is restored.
scrollLock.unlock(drawerOwner);
```

Restrictions intersect. If two owners allow nested areas, only the inner one is allowed. If their areas are disjoint, neither is allowed. An owner without an area blocks scrolling through the event filters.

Locking the same owner again replaces its restriction rather than adding another lock.

## Portals and frameworks

Pagehold works with the DOM, not the component tree.

When using React portals, Vue Teleport or similar mechanisms, mount dropdowns and other scrollable overlays inside the allowed area.

For example, use a portal target within the drawer rather than `document.body`.

Apply the appropriate overflow and overscroll styles to the actual scrollable containers.

## Browser behavior

The scroll-lock controller locks the root element with CSS and filters wheel events, single-touch movements and page-scroll keys based on the event target. It does not simulate scrolling, fix the body or stop event propagation.

The event filters are designed to preserve pinch zoom and native editing behavior. A scroll lock is not a focus trap or an input lock.

A few things to keep in mind:

- Native scroll containment relies on `overscroll-behavior`. [WebKit has a reported issue with non-overflowing containers](https://bugs.webkit.org/show_bug.cgi?id=243452).
- `scrollbar-gutter: stable` can prevent layout shifts caused by disappearing classic scrollbars.
- Shadow hosts inside an allowed area can receive permitted scrolling gestures, but elements inside shadow trees cannot be passed directly as areas.
- Programmatic scrolling remains possible. Focus, zoom and layout changes may also move the document.

The controller restores the original inline overflow and overscroll declarations when the last lock is released. Avoid changing these properties while locked.

Focus management, inert backgrounds, virtual keyboards, viewport adjustments and smooth-scroll engines remain the application's responsibility.

## License

[MIT](./LICENSE)
