# pagehold

A minimal, CSS-first scroll-lock library for modern browsers. It keeps scrolling native while preventing unwanted background scrolling.

Built for dialogs, drawers and page transitions, with independent lock owners and no runtime dependencies.

An alternative to body-scroll-lock that does not fix the body or emulate scrolling.

[![npm](https://img.shields.io/npm/v/pagehold.svg?colorB=brightgreen)](https://www.npmjs.com/package/pagehold)
[![Bundle size](https://img.shields.io/bundlephobia/minzip/pagehold)](https://bundlephobia.com/package/pagehold)
[![NPM Downloads](https://img.shields.io/npm/dm/pagehold.svg?style=flat)](https://www.npmjs.com/package/pagehold)

## Installation

```sh
npm install pagehold
```

## Quick start

```html
<section id="drawer">
  <p>Your scrollable content</p>
</section>
```

Make the allowed area scrollable and use `overscroll-behavior: contain` for native scroll containment.

```css
html {
  scrollbar-gutter: stable;
}

#drawer {
  max-height: 80vh;
  overflow: auto;
  overscroll-behavior: contain;
}
```

Pagehold does not set the size or appearance of the drawer.

Run after the drawer exists in the DOM:

```js
import { createScrollLock } from 'pagehold';

const scrollLock = createScrollLock(document);
const drawer = document.getElementById('drawer');

if (!drawer) throw new Error('Drawer not found');

// When the drawer opens.
scrollLock.lock(drawer, drawer);

// When the drawer closes.
scrollLock.unlock(drawer);
```

To lock the page without allowing a scrollable area, omit the second argument.

## Multiple owners

Each owner holds its own restriction.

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

Restrictions intersect. If two owners allow nested areas, only the inner area remains permitted. Disjoint areas allow neither. An owner without an area blocks scrolling through the event filters.

Locking the same owner again replaces its restriction rather than adding another lock.

## API

```ts
function createScrollLock(document: Document): ScrollLock;

interface ScrollLock {
  readonly isLocked: boolean;

  lock(owner: object, area?: HTMLElement | null): void;
  unlock(owner: object): void;
  dispose(): void;
}
```

- `isLocked` — whether any owners hold a lock.
- `lock()` — adds or updates an owner's restriction.
- `unlock()` — removes an owner's restriction. Unknown owners have no effect.
- `dispose()` — releases all locks and permanently closes the controller. Repeated disposal is safe; further `lock()` calls throw.

Owners are objects or functions compared by identity.

An area must be a connected HTML element in the controller's document and realm, outside shadow trees. Neither `html` nor `body` may be used as an area. Invalid arguments throw `TypeError` without changing existing restrictions.

Detached areas stop allowing scrolling until reconnected to the original document.

Use one active controller per document.

Imports are safe during SSR. Create the controller on the client.

## Portals and frameworks

Pagehold works with the DOM, not the component tree.

When using React portals, Vue Teleport or similar mechanisms, mount dropdowns and other scrollable overlays inside the allowed area.

For example, use a portal target within the drawer rather than `document.body`.

Apply the appropriate overflow and overscroll styles to the actual scrollable containers.

## Browser behavior

Pagehold locks the root element using CSS and filters wheel, single-touch movement and page-scroll keys by event target. It does not simulate scrolling, fix the body or stop event propagation.

The event filters are designed to preserve pinch zoom and native editing behavior. A scroll lock is not a focus trap or an input lock.

A few things to keep in mind:

- Native scroll containment relies on `overscroll-behavior`. [WebKit has a reported issue with non-overflowing containers](https://bugs.webkit.org/show_bug.cgi?id=243452).
- `scrollbar-gutter: stable` can prevent layout shifts caused by disappearing classic scrollbars.
- Shadow hosts inside an allowed area can receive permitted scrolling gestures, but elements inside shadow trees cannot be passed directly as areas.
- Programmatic scrolling remains possible. Focus, zoom and layout changes may also move the document.

Pagehold restores the original inline overflow and overscroll declarations when the last owner releases its lock. Avoid changing these properties while locked.

Focus management, inert backgrounds, virtual keyboards, viewport adjustments and smooth-scroll engines remain the application's responsibility.

## License

MIT
