import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { chromium, firefox, webkit } from 'playwright';

const source = await readFile(new URL('../dist/index.js', import.meta.url), 'utf8');
const baseline = await readFile(new URL('../index.js', import.meta.url), 'utf8');
const browsers = { chromium, webkit, firefox };
const html = `<!doctype html><html><head><style>
  html { scrollbar-gutter: stable; scroll-behavior: auto; }
  body { margin: 0; min-height: 5000px; }
  .area { width: 260px; height: 260px; overflow: auto; overscroll-behavior: contain; }
  #outer, #other { position: fixed; top: 20px; left: 20px; background: white; }
  #other { left: 320px; }
  #inner { width: 210px; height: 100px; }
  .long { height: 1200px; }
  #controls { position: fixed; top: 340px; left: 20px; }
</style></head><body style="--body: untouched">
  <div id="outer" class="area" tabindex="0">
    <div id="inner" class="area" tabindex="0"><div class="long">Nested content</div></div>
    <div class="long">Outer content</div>
  </div>
  <div id="other" class="area" tabindex="0"><div class="long">Other content</div></div>
  <div id="controls">
    <input id="text"><textarea id="textarea"></textarea>
    <input id="checkbox" type="checkbox"><input id="radio" type="radio" name="choice">
    <input id="radio2" type="radio" name="choice"><input id="range" type="range">
    <select id="select"><option>A</option><option>B</option></select>
    <button id="button" type="button"><span id="buttonChild">Activate</span></button>
    <div id="editable" contenteditable="true"><span id="editableChild">Edit</span>
      <span id="noneditable" contenteditable="false">Read</span></div>
  </div>
  <div id="background" tabindex="0">Background</div>
</body></html>`;

for (const name of (process.env.PAGEHOLD_BROWSERS ?? 'chromium,webkit').split(',')) {
  assert.ok(browsers[name], `Unknown browser: ${name}`);
  test(name, { timeout: 120_000 }, async (t) => {
    const browser = await browsers[name].launch();
    const context = await browser.newContext({ viewport: { width: 900, height: 700 } });
    await context.route('http://pagehold.test/**', (route) => {
      const path = new URL(route.request().url()).pathname;
      return route.fulfill({
        contentType: path.endsWith('.js') ? 'text/javascript' : 'text/html',
        body: path === '/index.js' ? source : path === '/legacy.js' ? baseline : html,
      });
    });

    async function run(title, check) {
      await t.test(title, async () => {
        const page = await context.newPage();
        try {
          await page.goto('http://pagehold.test/');
          await page.evaluate(async () => {
            window.api = await import('/index.js');
            window.originalLegacy = (await import('/legacy.js')).lockPageScroll;
            window.lock = api.createScrollLock(document);
            window.owner = {};
            window.secondOwner = {};
            window.outer = document.getElementById('outer');
            window.inner = document.getElementById('inner');
            window.other = document.getElementById('other');
            window.wheel = (target, options = {}) => {
              const event = new WheelEvent('wheel', {
                bubbles: true,
                cancelable: true,
                ...options,
              });
              target.dispatchEvent(event);
              return event.defaultPrevented;
            };
            window.styles = () =>
              [
                'overflow',
                'overflow-x',
                'overflow-y',
                'overscroll-behavior',
                'overscroll-behavior-x',
                'overscroll-behavior-y',
              ].map((property) => [
                document.documentElement.style.getPropertyValue(property),
                document.documentElement.style.getPropertyPriority(property),
              ]);
          });
          await check(page);
        } finally {
          await page.close();
        }
      });
    }

    try {
      await run('independent owners survive both acquisition and release orders', async (page) => {
        assert.equal(
          await page.evaluate(() => {
            for (const firstFull of [true, false]) {
              for (const releaseFull of [true, false]) {
                if (firstFull) {
                  lock.lock(owner);
                  lock.lock(secondOwner, outer);
                } else {
                  lock.lock(secondOwner, outer);
                  lock.lock(owner);
                }
                if (!lock.isLocked || !wheel(outer)) return false;
                lock.unlock(releaseFull ? owner : secondOwner);
                if (!lock.isLocked || wheel(outer) !== !releaseFull) return false;
                lock.unlock(releaseFull ? secondOwner : owner);
                if (lock.isLocked || wheel(document.body)) return false;
              }
            }
            return true;
          }),
          true,
        );
      });

      await run('repeat lock updates the area without accumulating owners', async (page) => {
        assert.deepEqual(
          await page.evaluate(() => {
            lock.lock(owner, outer);
            lock.lock(owner, outer);
            lock.unlock({});
            const first = [wheel(outer), wheel(other)];
            lock.lock(owner, other);
            const second = [wheel(outer), wheel(other)];
            lock.lock(owner);
            const full = wheel(other);
            lock.unlock(owner);
            lock.unlock(owner);
            return [first, second, full, lock.isLocked, wheel(other)];
          }),
          [[false, true], [true, false], true, false, false],
        );
      });

      await run('areas intersect and disjoint areas deny all targets', async (page) => {
        assert.deepEqual(
          await page.evaluate(() => {
            lock.lock(owner, outer);
            lock.lock(secondOwner, inner);
            const nested = [wheel(inner.firstElementChild), wheel(outer), wheel(other)];
            lock.lock(secondOwner, other);
            return [nested, wheel(inner), wheel(outer), wheel(other)];
          }),
          [[false, true, true], true, true, true],
        );
      });

      await run('invalid arguments preserve the existing owners and styles', async (page) => {
        assert.equal(
          await page.evaluate(() => {
            lock.lock(owner, outer);
            const before = JSON.stringify(styles());
            const rejected = (operation) => {
              try {
                operation();
                return false;
              } catch (error) {
                return error instanceof TypeError;
              }
            };
            for (const value of [null, undefined, 'owner', 1, false, Symbol(), 1n]) {
              if (!rejected(() => lock.lock(value)) || !rejected(() => lock.unlock(value)))
                return false;
            }
            const shadow = document.createElement('div');
            document.body.append(shadow);
            const shadowArea = document.createElement('div');
            shadow.attachShadow({ mode: 'open' }).append(shadowArea);
            const iframe = document.createElement('iframe');
            document.body.append(iframe);
            for (const area of [
              {},
              document,
              document.body,
              document.documentElement,
              document.createElement('div'),
              document.createElementNS('http://www.w3.org/2000/svg', 'svg'),
              shadowArea,
              iframe.contentDocument.body,
            ]) {
              if (!rejected(() => lock.lock(owner, area))) return false;
            }
            return (
              lock.isLocked && !wheel(outer) && wheel(other) && JSON.stringify(styles()) === before
            );
          }),
          true,
        );
      });

      await run('DOM validation and events use the supplied Document realm', async (page) => {
        assert.equal(
          await page.evaluate(() => {
            const iframe = document.createElement('iframe');
            document.body.append(iframe);
            const doc = iframe.contentDocument;
            const area = doc.createElement('div');
            doc.body.append(area);
            const controller = api.createScrollLock(doc);
            controller.lock(owner, area);
            const event = new iframe.contentWindow.WheelEvent('wheel', {
              bubbles: true,
              cancelable: true,
            });
            area.dispatchEvent(event);
            const outside = new iframe.contentWindow.WheelEvent('wheel', {
              bubbles: true,
              cancelable: true,
            });
            doc.body.dispatchEvent(outside);
            controller.dispose();
            const functionOwner = () => {};
            lock.lock(functionOwner);
            lock.unlock(functionOwner);
            return (
              !event.defaultPrevented &&
              outside.defaultPrevented &&
              !controller.isLocked &&
              !lock.isLocked
            );
          }),
          true,
        );
      });

      await run('detached areas fail closed and work again after reconnection', async (page) => {
        assert.deepEqual(
          await page.evaluate(() => {
            lock.lock(owner, outer);
            outer.remove();
            const detached = [lock.isLocked, wheel(other)];
            document.body.append(outer);
            const reconnected = wheel(outer);
            const foreignDocument = document.implementation.createHTMLDocument();
            foreignDocument.adoptNode(outer);
            return [detached, reconnected, wheel(other), lock.isLocked];
          }),
          [[true, true], false, true, true],
        );
      });

      await run(
        'CSSOM restores shorthands, longhands and mixed priorities without replacing other styles',
        async (page) => {
          assert.equal(
            await page.evaluate(() => {
              const style = document.documentElement.style;
              for (const initial of [
                '',
                'overflow:auto hidden!important;overscroll-behavior:contain none!important;color:red',
                'overflow-x:clip;overflow-y:scroll!important;overscroll-behavior-x:none!important;overscroll-behavior-y:auto',
                'overflow:visible!important;overflow-x:scroll;overscroll-behavior:contain;overscroll-behavior-y:none!important',
              ]) {
                style.cssText = initial;
                const before = JSON.stringify(styles());
                const hasOverscroll = CSS.supports('overscroll-behavior', 'none');
                const computedBefore = [
                  'overflow-x',
                  'overflow-y',
                  'overscroll-behavior-x',
                  'overscroll-behavior-y',
                ].map((property) =>
                  getComputedStyle(document.documentElement).getPropertyValue(property),
                );
                const body = document.body.getAttribute('style');
                lock.lock(owner);
                if (
                  style.getPropertyValue('overflow') !== 'hidden' ||
                  style.getPropertyPriority('overflow') !== 'important' ||
                  (hasOverscroll &&
                    (style.getPropertyValue('overscroll-behavior') !== 'none' ||
                      style.getPropertyPriority('overscroll-behavior') !== 'important'))
                )
                  return { phase: 'active', initial, actual: styles() };
                style.color = 'blue';
                style.setProperty('--external', 'retained');
                lock.unlock(owner);
                const computedAfter = [
                  'overflow-x',
                  'overflow-y',
                  'overscroll-behavior-x',
                  'overscroll-behavior-y',
                ].map((property) =>
                  getComputedStyle(document.documentElement).getPropertyValue(property),
                );
                if (
                  JSON.stringify(styles()) !== before ||
                  JSON.stringify(computedBefore) !== JSON.stringify(computedAfter) ||
                  style.color !== 'blue' ||
                  style.getPropertyValue('--external') !== 'retained' ||
                  document.body.getAttribute('style') !== body
                )
                  return {
                    phase: 'restored',
                    initial,
                    before: JSON.parse(before),
                    after: styles(),
                    computedBefore,
                    computedAfter,
                    body,
                    bodyAfter: document.body.getAttribute('style'),
                  };
              }
              return true;
            }),
            true,
          );
        },
      );

      await run(
        'first acquisition rolls back CSS and listeners when setup throws',
        async (page) => {
          assert.equal(
            await page.evaluate(() => {
              const style = document.documentElement.style;
              style.cssText =
                'overflow-x:clip;overflow-y:scroll!important;overscroll-behavior:contain';
              const before = JSON.stringify(styles());
              for (const failure of ['style', 'listener']) {
                const setProperty = style.setProperty;
                const addEventListener = document.addEventListener;
                if (failure === 'style') {
                  style.setProperty = function (...args) {
                    setProperty.apply(this, args);
                    if (args[0] === 'overscroll-behavior') throw new Error('Style setup failed');
                  };
                } else {
                  document.addEventListener = function (...args) {
                    addEventListener.apply(this, args);
                    if (args[0] === 'touchmove') throw new Error('Listener setup failed');
                  };
                }
                let threw = false;
                try {
                  lock.lock(owner);
                } catch {
                  threw = true;
                } finally {
                  style.setProperty = setProperty;
                  document.addEventListener = addEventListener;
                }
                if (!threw || lock.isLocked || JSON.stringify(styles()) !== before || wheel(other))
                  return false;
                lock.lock(owner);
                lock.unlock(owner);
                if (lock.isLocked || JSON.stringify(styles()) !== before || wheel(other))
                  return false;
              }
              return true;
            }),
            true,
          );
        },
      );

      await run(
        'dispose restores styles, removes handlers and permanently closes the controller',
        async (page) => {
          assert.deepEqual(
            await page.evaluate(() => {
              const before = JSON.stringify(styles());
              lock.lock(owner);
              lock.dispose();
              lock.dispose();
              lock.unlock(owner);
              let throws = false;
              try {
                lock.lock(owner);
              } catch (error) {
                throws = error instanceof Error;
              }
              return [lock.isLocked, wheel(other), JSON.stringify(styles()) === before, throws];
            }),
            [false, false, true, true],
          );
        },
      );

      await run(
        'wheel and synthetic touch filters preserve zoom and event propagation',
        async (page) => {
          assert.deepEqual(
            await page.evaluate(() => {
              lock.lock(owner, outer);
              const touch = (target, count, cancelable = true) => {
                const event = new Event('touchmove', { bubbles: true, cancelable });
                Object.defineProperty(event, 'touches', {
                  value: Array.from({ length: count }, () => ({})),
                });
                target.dispatchEvent(event);
                return event.defaultPrevented;
              };
              let propagated = false;
              other.addEventListener('wheel', () => {
                propagated = true;
              });
              const result = [
                wheel(other),
                wheel(other, { ctrlKey: true }),
                wheel(outer),
                wheel(other, { cancelable: false }),
                touch(other, 1),
                touch(other, 2),
                touch(outer, 1),
                touch(other, 1, false),
              ];
              return [...result, propagated];
            }),
            [true, false, false, false, true, false, false, false, true],
          );
        },
      );

      await run(
        'keyboard filtering preserves editing and native controls without exempting unrelated page keys',
        async (page) => {
          assert.equal(
            await page.evaluate(() => {
              lock.lock(owner);
              const key = (id, value, options = {}) => {
                const event = new KeyboardEvent('keydown', {
                  bubbles: true,
                  cancelable: true,
                  key: value,
                  ...options,
                });
                document.getElementById(id).dispatchEvent(event);
                return event.defaultPrevented;
              };
              for (const value of [
                'ArrowUp',
                'ArrowDown',
                'ArrowLeft',
                'ArrowRight',
                'PageUp',
                'PageDown',
                'Home',
                'End',
                ' ',
                'Spacebar',
              ]) {
                if (!key('background', value)) return false;
              }
              const cases = [
                ['text', 'ArrowLeft', false],
                ['text', ' ', false],
                ['text', 'PageDown', true],
                ['textarea', 'PageDown', false],
                ['editableChild', 'Home', false],
                ['noneditable', 'Home', true],
                ['checkbox', ' ', false],
                ['checkbox', 'ArrowDown', true],
                ['radio', 'ArrowRight', false],
                ['range', 'Home', false],
                ['range', 'PageDown', false],
                ['range', ' ', true],
                ['select', 'PageDown', false],
                ['buttonChild', ' ', false],
                ['buttonChild', 'PageDown', true],
              ];
              for (const [id, value, prevented] of cases)
                if (key(id, value) !== prevented) return false;
              for (const value of ['Tab', 'Enter', 'Escape', 'a'])
                if (key('background', value)) return false;
              for (const modifier of ['altKey', 'ctrlKey', 'metaKey', 'isComposing']) {
                if (key('background', 'Home', { [modifier]: true })) return false;
              }
              if (!key('background', ' ', { shiftKey: true })) return false;
              lock.lock(owner, outer);
              return !key('inner', 'PageDown');
            }),
            true,
          );
        },
      );

      await run(
        'real keyboard actions still edit text and operate controls under a full lock',
        async (page) => {
          await page.evaluate(() => {
            lock.lock(owner);
            window.clicks = 0;
            document.getElementById('button').onclick = () => {
              window.clicks++;
            };
          });
          await page.locator('#text').focus();
          await page.keyboard.type('hello');
          await page.keyboard.press('Home');
          await page.keyboard.press('ArrowRight');
          await page.keyboard.type('!');
          assert.equal(await page.locator('#text').inputValue(), 'h!ello');
          await page.locator('#textarea').focus();
          await page.keyboard.type('line');
          await page.keyboard.press('Enter');
          await page.keyboard.type('two');
          assert.equal(await page.locator('#textarea').inputValue(), 'line\ntwo');
          await page.locator('#checkbox').focus();
          await page.keyboard.press('Space');
          assert.equal(await page.locator('#checkbox').isChecked(), true);
          await page.locator('#button').focus();
          await page.keyboard.press('Space');
          assert.equal(await page.evaluate(() => clicks), 1);
          await page.locator('#range').focus();
          await page.keyboard.press('Home');
          await page.keyboard.press('ArrowRight');
          assert.equal(await page.locator('#range').inputValue(), '1');
          await page.locator('#select').focus();
          await page.keyboard.press('Home');
          await page.keyboard.press('ArrowDown');
          assert.equal(await page.locator('#select').inputValue(), 'B');
        },
      );

      await run(
        'native wheel scrolling stays inside the area, including its boundary',
        async (page) => {
          await page.evaluate(() => {
            window.scrollTo(0, 500);
            lock.lock(owner, outer);
          });
          await page.mouse.move(260, 240);
          await page.mouse.wheel(0, 180);
          await page.waitForFunction(() => outer.scrollTop > 0);
          assert.equal(await page.evaluate(() => window.scrollY), 500);
          await page.evaluate(() => {
            outer.scrollTop = outer.scrollHeight;
          });
          await page.mouse.wheel(0, 250);
          await page.mouse.move(750, 550);
          await page.mouse.wheel(0, 250);
          await page.waitForTimeout(100);
          assert.equal(await page.evaluate(() => window.scrollY), 500);
          await page.evaluate(() => {
            window.scrollTo(0, 900);
          });
          assert.equal(await page.evaluate(() => window.scrollY), 900);
        },
      );

      await run(
        'legacy API matches 0.0.1 in the real CSSOM with nested LIFO cleanup',
        async (page) => {
          assert.equal(
            await page.evaluate(() => {
              const style = document.documentElement.style;
              for (const legacy of [api.lockPageScroll, originalLegacy]) {
                style.cssText =
                  'overflow-x:clip;overflow-y:scroll!important;color:red;overscroll-behavior:contain';
                const before = JSON.stringify(styles());
                const body = document.body.getAttribute('style');
                const first = legacy();
                const second = legacy();
                second();
                if (style.getPropertyValue('overflow') !== 'hidden') return false;
                first();
                first();
                if (
                  JSON.stringify(styles()) !== before ||
                  style.color !== 'red' ||
                  document.body.getAttribute('style') !== body
                )
                  return false;
              }
              return true;
            }),
            true,
          );
        },
      );
    } finally {
      await browser.close();
    }
  });
}
