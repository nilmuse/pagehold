# pagehold

Lightweight utility for locking page scroll.

## Installation

```bash
npm install pagehold
```

## Quick start

```js
import { lockPageScroll } from 'pagehold';

const unlock = lockPageScroll();
// Restore scrolling when finished.
unlock();
```

Call in a browser. The returned function restores the previous inline overflow styles.
If locks are nested, restore them in reverse order.

## License

MIT
