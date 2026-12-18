# pagehold

A minimal scroll-lock library for modern browsers, designed to preserve native scrolling behavior rather than emulate it.

Independent lock owners let dialogs, drawers, and page transitions share scroll restrictions without interfering with each other's lifecycle.

[![npm](https://img.shields.io/npm/v/pagehold.svg?colorB=brightgreen)](https://www.npmjs.com/package/pagehold)
[![npm dev](https://img.shields.io/npm/v/pagehold/dev.svg)](https://www.npmjs.com/package/pagehold?activeTab=versions)
[![NPM Downloads](https://img.shields.io/npm/dm/pagehold.svg?style=flat)](https://www.npmjs.com/package/pagehold)

## Status

Experimental, under active development. The API and browser compatibility are not yet considered stable.

The `dev` prerelease includes `createScrollLock()`. The default npm `latest` release, `0.0.1`, provides only the legacy `lockPageScroll()` function.

## Design philosophy

- CSS-first approach.
- Native scrolling rather than JavaScript-based scroll emulation.
- No body fixation.
- Minimal event interception.
- Browser workarounds introduced only when justified by reproducible testing.
- No runtime dependencies.

The project is informed by experiments with scroll locking, native focus behavior, and virtual keyboards on iOS Safari.

The goal is to keep the implementation small, predictable, and maintainable without attempting to control every browser-driven viewport change.

## Installation

```bash
npm install pagehold@dev
```

For reproducible integration, pin a specific version, for example `npm install --save-exact pagehold@0.1.0-dev.2`. The `dev` tag can move to a newer prerelease.

## Quick start

Run after the elements exist:

```html
<section id="drawer">
  <button id="close" type="button">Close</button>
  <p>Your scrollable content</p>
</section>
```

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

```js
import { createScrollLock } from 'pagehold';

const drawer = document.getElementById('drawer');
const closeButton = drawer?.querySelector('#close');

if (!drawer || !closeButton) {
  throw new Error('Expected the drawer and its close button');
}

const scrollLock = createScrollLock(document);
const drawerOwner = {};

closeButton.addEventListener('click', () => {
  scrollLock.unlock(drawerOwner);
}, { once: true });
scrollLock.lock(drawerOwner, drawer);
```

The document is locked while native scrolling remains available inside the drawer. The application owns the drawer's visibility, focus and lifecycle.

## API

`createScrollLock(document: Document): ScrollLock` creates an initially unlocked controller for a browser HTML Document. Creating it does not change styles or register event handlers. Imports are SSR-safe; create controllers on the client.

| Member | Behavior |
| --- | --- |
| `readonly isLocked: boolean` | Whether the controller has any active owners. |
| `lock(owner: object, area?: HTMLElement \| null): void` | Adds a restriction or replaces this owner's existing restriction. An omitted or `null` area blocks scrolling everywhere within the event-filtering contract. |
| `unlock(owner: object): void` | Removes this owner's restriction. An unknown owner is a no-op. The last release restores styles and removes handlers. |
| `dispose(): void` | Releases all owners and resources permanently. Repeated calls and subsequent `unlock()` calls are safe; subsequent `lock()` calls throw `Error`. |

Owners are non-null objects or functions, compared by identity. Keep the same owner for its entire lifetime; repeated locking does not increment a counter. Invalid owners throw `TypeError`.

A non-null area must be a connected HTML element in the supplied Document's light DOM, excluding `html` and `body`. Invalid documents or areas throw `TypeError`. Invalid arguments leave existing restrictions unchanged, and failed first acquisition rolls back its styles and handlers.

An area detached or moved to another Document stops allowing events without releasing its owner. Reconnecting it to the original Document makes it usable again.

### Independent owners

Continuing the drawer example:

```js
const waveOwner = {};

scrollLock.lock(waveOwner); // Temporarily block the drawer as well.
scrollLock.unlock(waveOwner); // The drawer owner's restriction remains.
```

Restrictions intersect: an event is allowed only inside every owner's area. Nested areas permit the inner area; disjoint areas permit neither. Any owner without an area blocks scrolling through the filters. Acquisition and release order do not change the remaining restrictions.

Call `scrollLock.dispose()` when the controller's lifetime ends. Use one simultaneously active controller per Document; independent controllers and separate package copies do not coordinate.

## CSS requirements

Give the allowed area suitable geometry, `overflow: auto` (or `scroll`) and `overscroll-behavior: contain` on the axes you need to contain. Actual overflow and a fixed height are not API requirements: short content and sizes constrained with `max-height` are valid. Native `overscroll-behavior` support is required for containment; no JavaScript fallback is provided. WebKit has a [reported containment defect for content that does not overflow](https://bugs.webkit.org/show_bug.cgi?id=243452); verify short and dynamically resized areas on your target devices.

Pagehold does not size or style allowed areas. CSS containment must prevent scrolling from chaining beyond the permitted region; the event filter does not inspect scroll direction, available space or ancestor scrollability.

Use `html { scrollbar-gutter: stable; }` to reserve space for classic scrollbars. Pagehold intentionally provides no JavaScript scrollbar compensation and does not change body geometry.

The controller temporarily owns the root element's `overflow` and `overscroll-behavior` groups, including physical and logical axes. It restores their original inline values, priorities and relative order on final release, including values supplied through shorthands, while preserving unrelated inline changes. Avoid competing writes to these groups while locked; root `all` resets and CSS animations or transitions affecting them are outside this ownership contract. The full `style` text and the position of managed declarations among unrelated properties are not preserved verbatim.

## Legacy API

```js
import { lockPageScroll } from 'pagehold';

const unlock = lockPageScroll();
// Restore scrolling when finished.
unlock();
```

Call in a browser. The returned function restores the previous inline overflow styles.
If locks are nested, restore them in reverse order.

This export retains the `0.0.1` behavior: it sets root `overflow: hidden !important`, without owner coordination or input handlers. Independent overlapping locks are not supported. Do not mix it with an active `createScrollLock()` controller on the same Document.

## Limitations

- The controller sets root `overflow: hidden !important` and `overscroll-behavior: none !important`. It filters cancelable wheel, single-touch movement and page-scroll keys by event target; it does not emulate scrolling or stop event propagation.
- Ctrl+wheel and multitouch zoom remain available. Native editing and form-control keys are preserved, including textarea scrolling and caret movement. These exceptions also apply outside allowed areas; a full lock is not an input or focus trap. Custom widget keyboard behavior is not inferred.
- A controller covers its supplied Document only. Open and closed shadow hosts inside a permitted light DOM area can receive allowed events; hosts outside it are blocked. Events are classified by their retargeted host, so keyboard exceptions for internal shadow controls may differ. Internal shadow elements cannot be passed directly as areas.
- Areas follow the actual DOM, independent of framework component hierarchy. Mount portals, dropdowns and other scrollable overlays inside the allowed area; elements portaled outside it are blocked. Separate embedded Documents are not coordinated.
- HTML elements created in another realm and adopted into this Document are outside the supported area contract. Document-wide editing with `document.designMode = 'on'` is not supported; use light DOM `contenteditable` or native form controls.
- Body styles, focus, `inert`, virtual keyboards, visualViewport, routing and smooth-scroll engines belong to the application. Pagehold does not fix body, restore `scrollY` or compensate for disappearing scrollbars.
- Intentional programmatic scrolling remains possible. Browser-driven focus scrolling, zoom and layout changes can move the document; absolute immobility is not guaranteed.
- The Safari iOS research informs the design but does not establish a browser support matrix for this implementation. Desktop automation does not replace physical Safari/PWA testing.

## License

MIT
