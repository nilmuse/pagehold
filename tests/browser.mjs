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
    const browser = await browsers[name].launch(
      name === 'chromium' ? { ignoreDefaultArgs: ['--hide-scrollbars'] } : {},
    );
    const context = await browser.newContext({ viewport: { width: 900, height: 700 } });
    await context.route('http://pagehold.test/**', (route) => {
      const path = new URL(route.request().url()).pathname;
      return route.fulfill({
        contentType: path.endsWith('.js') ? 'text/javascript' : 'text/html',
        body: path === '/index.js' ? source : path === '/legacy.js' ? baseline : html,
      });
    });

    async function clonePage(page) {
      const baselinePage = await context.newPage();
      await baselinePage.setContent(await page.content());
      await baselinePage.evaluate(() => {
        window.outer = document.getElementById('outer');
        window.inner = document.getElementById('inner');
        window.lastWheelEvent = null;
        document.addEventListener(
          'wheel',
          (event) => {
            window.lastWheelEvent = event;
          },
          { capture: true, passive: true },
        );
      });
      return baselinePage;
    }

    async function observeWheel(page, deltaX, deltaY) {
      const before = await page.evaluate(() => {
        const rect = inner.getBoundingClientRect();
        const point = { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 };
        const hit = document.elementFromPoint(point.x, point.y);
        return {
          positions: {
            inner: [inner.scrollLeft, inner.scrollTop],
            outer: [outer.scrollLeft, outer.scrollTop],
            document: [scrollX, scrollY],
          },
          point,
          hitInside: hit === inner || inner.contains(hit),
        };
      });
      await page.evaluate(() => {
        window.lastWheelEvent = null;
      });
      await page.mouse.move(before.point.x, before.point.y);
      await page.mouse.wheel(deltaX, deltaY);
      await page.waitForTimeout(120);
      const after = await page.evaluate(() => ({
        positions: {
          inner: [inner.scrollLeft, inner.scrollTop],
          outer: [outer.scrollLeft, outer.scrollTop],
          document: [scrollX, scrollY],
        },
        wheelTarget: {
          name: window.lastWheelEvent?.target.id || window.lastWheelEvent?.target.nodeName,
          insideInner: Boolean(
            window.lastWheelEvent && inner.contains(window.lastWheelEvent.target),
          ),
          defaultPrevented: window.lastWheelEvent?.defaultPrevented,
        },
      }));
      return { before, after };
    }

    async function setScroll(page, state) {
      await page.evaluate((state) => {
        inner.scrollLeft = state.inner[0];
        inner.scrollTop = state.inner[1];
        outer.scrollLeft = state.outer[0];
        outer.scrollTop = state.outer[1];
        window.scrollTo(state.document[0], state.document[1]);
      }, state);
      await page.evaluate(
        () => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))),
      );
    }

    async function readPositions(page) {
      return page.evaluate(() => ({
        inner: [inner.scrollLeft, inner.scrollTop],
        outer: [outer.scrollLeft, outer.scrollTop],
        document: [scrollX, scrollY],
      }));
    }

    function externalHeld(before, after) {
      return (
        before.outer.every((value, index) => after.outer[index] === value) &&
        before.document.every((value, index) => after.document[index] === value)
      );
    }

    async function readCssBaseline(page) {
      return page.evaluate(() => ({
        supported: CSS.supports('overscroll-behavior', 'contain'),
        innerOverscroll: getComputedStyle(inner).overscrollBehavior,
        rootOverflow: getComputedStyle(document.documentElement).overflow,
        rootOverscroll: getComputedStyle(document.documentElement).overscrollBehavior,
      }));
    }

    // Keep a single native clone per scenario so wheel transaction history is preserved.

    async function run(title, check) {
      await t.test(title, async (t) => {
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
                'overflow-inline',
                'overflow-block',
                'overscroll-behavior',
                'overscroll-behavior-x',
                'overscroll-behavior-y',
                'overscroll-behavior-inline',
                'overscroll-behavior-block',
              ].map((property) => [
                document.documentElement.style.getPropertyValue(property),
                document.documentElement.style.getPropertyPriority(property),
              ]);
          });
          await check(page, t);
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
        'physical and logical declarations retain computed semantics and cascade order',
        async (page, t) => {
          const failures = await page.evaluate(() => {
            const root = document.documentElement;
            const style = root.style;
            const failures = [];
            for (const group of ['overflow', 'overscroll-behavior']) {
              if (!CSS.supports(`${group}-inline`, 'auto')) continue;
              const logicalValue = group === 'overflow' ? 'scroll' : 'contain';
              const lockedValue = group === 'overflow' ? 'hidden' : 'none';
              const properties = ['x', 'y', 'inline', 'block'].map((axis) => `${group}-${axis}`);
              const computed = () =>
                properties.map((property) => getComputedStyle(root).getPropertyValue(property));
              for (const writingMode of ['horizontal-tb', 'vertical-rl', 'vertical-lr']) {
                for (const initial of [
                  '',
                  `${group}-x:auto!important;${group}-inline:${logicalValue}!important`,
                  `${group}-y:auto!important;${group}-block:${logicalValue}!important`,
                  `${group}-inline:${logicalValue}!important;${group}-x:auto!important`,
                  `${group}-block:${logicalValue}!important;${group}-y:auto!important`,
                  `${group}:auto!important;${group}-inline:${logicalValue}!important`,
                  `${group}-block:${logicalValue};${group}:auto!important`,
                  `${group}-x:auto;${group}-inline:${logicalValue}!important;${group}-y:auto!important;${group}-block:${logicalValue}`,
                ]) {
                  style.cssText = initial;
                  style.writingMode = writingMode;
                  const before = computed();
                  lock.lock(owner);
                  const active = computed();
                  style.color = 'blue';
                  style.setProperty('--external', 'retained');
                  lock.unlock(owner);
                  const after = computed();
                  if (
                    active.some((value) => value !== lockedValue) ||
                    JSON.stringify(before) !== JSON.stringify(after) ||
                    style.color !== 'blue' ||
                    style.getPropertyValue('--external') !== 'retained'
                  )
                    failures.push({ group, writingMode, initial, before, active, after });
                }
              }
              style.cssText = `${group}-x:auto!important;${group}-inline:${logicalValue}!important`;
              style.writingMode = 'vertical-rl';
              const expected = computed();
              style.writingMode = 'horizontal-tb';
              lock.lock(owner);
              style.writingMode = 'vertical-rl';
              lock.unlock(owner);
              if (JSON.stringify(computed()) !== JSON.stringify(expected))
                failures.push({
                  group,
                  phase: 'writing-mode changed',
                  expected,
                  after: computed(),
                });
            }
            return failures;
          });
          assert.deepEqual(failures, []);
          if (!(await page.evaluate(() => CSS.supports('overscroll-behavior-inline', 'auto'))))
            t.diagnostic(
              'Logical overscroll restoration is not asserted: this engine lacks support.',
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
                'overflow-x:clip;overflow-inline:scroll!important;overflow-y:scroll!important;overscroll-behavior:contain;overscroll-behavior-block:none!important';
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
        'nested areas contain real wheel scrolling on both axes and at both boundaries',
        async (page, t) => {
          await page.evaluate(() => {
            document.body.style.minWidth = '5000px';
            outer.style.padding = '20px';
            inner.firstElementChild.style.width = '1200px';
            outer.lastElementChild.style.width = '1200px';
            window.scrollTo(400, 500);
            lock.lock(owner, outer);
            lock.lock(secondOwner, inner);
          });
          assert.deepEqual(
            await page.evaluate(() => ({
              inner: [
                inner.scrollWidth > inner.clientWidth,
                inner.scrollHeight > inner.clientHeight,
              ],
              outer: [
                outer.scrollWidth > outer.clientWidth,
                outer.scrollHeight > outer.clientHeight,
              ],
              document: [
                document.documentElement.scrollWidth > innerWidth,
                document.documentElement.scrollHeight > innerHeight,
              ],
            })),
            { inner: [true, true], outer: [true, true], document: [true, true] },
          );
          const limits = await page.evaluate(() => ({
            inner: [inner.scrollWidth - inner.clientWidth, inner.scrollHeight - inner.clientHeight],
            outer: [outer.scrollWidth - outer.clientWidth, outer.scrollHeight - outer.clientHeight],
            document: [
              document.documentElement.scrollWidth - innerWidth,
              document.documentElement.scrollHeight - innerHeight,
            ],
          }));
          await page.evaluate(() => {
            window.lastWheelEvent = null;
            document.addEventListener(
              'wheel',
              (event) => {
                window.lastWheelEvent = event;
              },
              {
                capture: true,
                passive: true,
              },
            );
          });
          await t.test('native boundary containment', async (t) => {
            const native = await clonePage(page);
            const nativeCss = await readCssBaseline(native);
            const actualCss = await readCssBaseline(page);
            const boundaryCases = [
              ['x', false, -180],
              ['y', false, -180],
              ['x', true, 180],
              ['y', true, 180],
            ];
            const positions = [];
            let nativeFailed = !nativeCss.supported;
            const nativeBoundaryHeld = [];
            try {
              for (const target of [native, page]) {
                await setScroll(target, { inner: [0, 0], outer: [0, 0], document: [400, 500] });
                for (const [deltaX, deltaY, axis] of [
                  [120, 0, 'x'],
                  [0, 120, 'y'],
                ]) {
                  const index = axis === 'x' ? 0 : 1;
                  const initial = await observeWheel(target, deltaX, deltaY);
                  assert.equal(initial.before.hitInside, true);
                  assert.equal(initial.after.wheelTarget.insideInner, true);
                  assert.equal(initial.after.wheelTarget.defaultPrevented, false);
                  assert.ok(initial.after.positions.inner[index] > 0);
                  assert.ok(externalHeld(initial.before.positions, initial.after.positions));
                }
                for (const [axis, end, delta] of boundaryCases) {
                  const index = axis === 'x' ? 0 : 1;
                  const state = {
                    inner: [
                      axis === 'x' && end ? limits.inner[0] : 0,
                      axis === 'y' && end ? limits.inner[1] : 0,
                    ],
                    outer: [axis === 'x' && delta < 0 ? 1 : 0, axis === 'y' && delta < 0 ? 1 : 0],
                    document: [400, 500],
                  };
                  await setScroll(target, state);
                  const before = await readPositions(target);
                  assert.deepEqual(before, state);
                  if (delta > 0) {
                    assert.ok(before.outer[index] < limits.outer[index]);
                    assert.ok(before.document[index] < limits.document[index]);
                  } else {
                    assert.ok(before.outer[index] > 0);
                    assert.ok(before.document[index] > 0);
                  }
                  const result = await observeWheel(
                    target,
                    axis === 'x' ? delta : 0,
                    axis === 'y' ? delta : 0,
                  );
                  assert.equal(result.before.hitInside, true);
                  assert.equal(result.after.wheelTarget.insideInner, true);
                  assert.equal(result.after.wheelTarget.defaultPrevented, false);
                  assert.equal(result.after.positions.inner[index], before.inner[index]);
                  const held = externalHeld(before, result.after.positions);
                  if (target === page)
                    assert.deepEqual(result.after.positions.document, before.document);
                  if (target === native) nativeBoundaryHeld.push(held);
                  else {
                    const boundaryIndex = boundaryCases.findIndex(
                      ([a, e]) => a === axis && e === end,
                    );
                    if (nativeCss.supported && nativeBoundaryHeld[boundaryIndex])
                      assert.ok(
                        held,
                        'pagehold must contain a boundary wheel held by the native CSS baseline',
                      );
                  }
                  positions.push({
                    target: target === native ? 'native' : 'pagehold',
                    axis,
                    end,
                    before,
                    after: result.after.positions,
                    held,
                  });
                }
                if (target === native && nativeBoundaryHeld.some((held) => !held))
                  nativeFailed = true;
              }
            } finally {
              await native.close();
            }
            if (nativeFailed) {
              t.diagnostic(
                `Native CSS containment baseline and pagehold positions: ${JSON.stringify({ nativeCss, actualCss, positions })}`,
              );
              t.skip('The native CSS baseline did not contain every boundary wheel.');
            }
          });
          await page.mouse.move(400, 180);
          const beforeOutside = await page.evaluate(() => ({
            inner: [inner.scrollLeft, inner.scrollTop],
            outer: [outer.scrollLeft, outer.scrollTop],
            other: [other.scrollLeft, other.scrollTop],
            document: [scrollX, scrollY],
          }));
          await page.mouse.wheel(0, 180);
          await page.waitForTimeout(150);
          assert.deepEqual(
            await page.evaluate(() => ({
              inner: [inner.scrollLeft, inner.scrollTop],
              outer: [outer.scrollLeft, outer.scrollTop],
              other: [other.scrollLeft, other.scrollTop],
              document: [scrollX, scrollY],
            })),
            beforeOutside,
          );
        },
      );

      await run(
        'short, long and dynamically resized areas keep the background in place',
        async (page, t) => {
          await page.evaluate(() => {
            document.body.style.minWidth = '5000px';
            window.scrollTo(400, 500);
            outer.style.height = '120px';
            outer.style.padding = '20px';
            outer.style.maxHeight = 'none';
            inner.style.height = 'auto';
            inner.style.maxHeight = '100px';
            outer.lastElementChild.style.width = '1200px';
            lock.lock(owner, outer);
          });
          assert.deepEqual(
            await page.evaluate(() => ({
              outer: [
                outer.scrollWidth > outer.clientWidth,
                outer.scrollHeight > outer.clientHeight,
              ],
              document: [
                document.documentElement.scrollWidth > innerWidth,
                document.documentElement.scrollHeight > innerHeight,
              ],
            })),
            { outer: [true, true], document: [true, true] },
          );
          await page.evaluate(() => {
            window.lastWheelEvent = null;
            document.addEventListener(
              'wheel',
              (event) => {
                window.lastWheelEvent = event;
              },
              { capture: true, passive: true },
            );
          });
          await t.test('native containment while content changes', async (t) => {
            const native = await clonePage(page);
            const nativeCss = await readCssBaseline(native);
            const actualCss = await readCssBaseline(page);
            let nativeFailed = !nativeCss.supported;
            let nativeLongUnavailable = false;
            const nativeResults = [];
            const positions = [];
            try {
              for (const target of [native, page]) {
                await setScroll(target, { inner: [0, 0], outer: [0, 1], document: [400, 500] });
                let inputIndex = 0;
                for (const height of ['60px', '1200px', '60px', '1200px']) {
                  await target.evaluate((height) => {
                    inner.firstElementChild.style.height = height;
                  }, height);
                  const short = height === '60px';
                  assert.equal(
                    await target.evaluate(() => inner.scrollHeight > inner.clientHeight),
                    !short,
                  );
                  for (const [direction, deltaY] of [
                    ['down', 180],
                    ['up', -180],
                  ]) {
                    const state = await target.evaluate(() => ({
                      inner: [0, 0],
                      outer: [0, 1],
                      document: [scrollX, scrollY],
                    }));
                    await setScroll(target, state);
                    const before = await readPositions(target);
                    assert.deepEqual(before, state);
                    const room = await target.evaluate(() => ({
                      outer: [
                        outer.scrollWidth - outer.clientWidth,
                        outer.scrollHeight - outer.clientHeight,
                      ],
                      document: [
                        document.documentElement.scrollWidth - innerWidth,
                        document.documentElement.scrollHeight - innerHeight,
                      ],
                    }));
                    if (deltaY > 0) {
                      assert.ok(before.outer[1] < room.outer[1]);
                      assert.ok(before.document[1] < room.document[1]);
                    } else {
                      assert.ok(before.outer[1] > 0);
                      assert.ok(before.document[1] > 0);
                    }
                    const result = await observeWheel(target, 0, deltaY);
                    assert.equal(result.before.hitInside, true);
                    assert.equal(result.after.wheelTarget.insideInner, true);
                    assert.equal(result.after.wheelTarget.defaultPrevented, false);
                    const held = externalHeld(before, result.after.positions);
                    if (target === page)
                      assert.deepEqual(result.after.positions.document, before.document);
                    if (target === native) {
                      if (!held) nativeFailed = true;
                      nativeResults.push({
                        held,
                        innerMoved: result.after.positions.inner[1] > before.inner[1],
                      });
                      if (!short && direction === 'down' && !nativeResults[inputIndex].innerMoved)
                        nativeLongUnavailable = true;
                    } else {
                      if (short) assert.equal(result.after.positions.inner[1], 0);
                      if (!short && direction === 'down' && nativeResults[inputIndex].innerMoved)
                        assert.ok(result.after.positions.inner[1] > 0);
                      if (nativeCss.supported && nativeResults[inputIndex].held)
                        assert.ok(
                          held,
                          'pagehold must contain wheels held by the native CSS baseline',
                        );
                    }
                    positions.push({
                      target: target === native ? 'native' : 'pagehold',
                      height,
                      direction,
                      before,
                      after: result.after.positions,
                      held,
                    });
                    inputIndex += 1;
                  }
                }
              }
            } finally {
              await native.close();
            }
            if (nativeFailed || nativeLongUnavailable) {
              t.diagnostic(
                `Native CSS containment baseline and pagehold positions: ${JSON.stringify({ nativeCss, actualCss, nativeLongUnavailable, positions })}`,
              );
              t.skip(
                'The native CSS baseline was unsupported, failed containment, or did not scroll long content in this sequence.',
              );
            }
          });
        },
      );

      await run('portaled elements follow their actual DOM placement', async (page) => {
        assert.deepEqual(
          await page.evaluate(() => {
            const portal = document.createElement('div');
            outer.append(portal);
            lock.lock(owner, outer);
            const inside = wheel(portal);
            other.append(portal);
            return [inside, wheel(portal)];
          }),
          [false, true],
        );
      });

      for (const mode of ['open', 'closed']) {
        await run(
          `${mode} shadow hosts inside and outside an area filter and scroll natively`,
          async (page) => {
            assert.deepEqual(
              await page.evaluate((mode) => {
                const makeScroller = (area) => {
                  const host = document.createElement('div');
                  area.replaceChildren(host);
                  const shadow = host.attachShadow({ mode });
                  shadow.innerHTML =
                    '<div style="height:120px;width:180px;overflow:auto;overscroll-behavior:contain"><div style="height:1200px">Content</div></div>';
                  return shadow.firstElementChild;
                };
                window.shadowInside = makeScroller(outer);
                window.shadowOutside = makeScroller(other);
                window.scrollTo(0, 500);
                lock.lock(owner, outer);
                let rejected = false;
                try {
                  lock.lock(secondOwner, shadowInside);
                } catch (error) {
                  rejected = error instanceof TypeError;
                }
                return [
                  wheel(shadowInside, { composed: true }),
                  wheel(shadowOutside, { composed: true }),
                  rejected,
                ];
              }, mode),
              [false, true, true],
            );
            await page.mouse.move(70, 70);
            await page.mouse.wheel(0, 180);
            await page.waitForFunction(() => shadowInside.scrollTop > 0);
            await page.mouse.move(370, 70);
            await page.mouse.wheel(0, 180);
            await page.waitForTimeout(150);
            assert.deepEqual(
              await page.evaluate(() => [shadowOutside.scrollTop, scrollY]),
              [0, 500],
            );
          },
        );
      }

      await run('stable classic scrollbar gutter preserves document geometry', async (page, t) => {
        const before = await page.evaluate(() => {
          const root = document.documentElement;
          return {
            supported: CSS.supports('scrollbar-gutter', 'stable'),
            gutter: innerWidth - root.clientWidth,
            width: document.body.getBoundingClientRect().width,
          };
        });
        if (!before.supported || before.gutter <= 0) {
          t.skip('A supported classic document scrollbar is not available in this engine.');
          return;
        }
        for (const locked of [true, false]) {
          await page.evaluate((locked) => {
            if (locked) lock.lock(owner);
            else lock.unlock(owner);
          }, locked);
          assert.equal(
            await page.evaluate(() => document.body.getBoundingClientRect().width),
            before.width,
          );
        }
      });

      await run('a native nested scrollbar remains operable under lock', async (page, t) => {
        const geometry = await page.evaluate(() => {
          const rect = inner.getBoundingClientRect();
          lock.lock(owner, outer);
          return {
            x: rect.right - 5,
            y: rect.bottom - 15,
            gutter: inner.offsetWidth - inner.clientWidth,
          };
        });
        if (geometry.gutter <= 0) {
          t.skip('This engine exposes no classic nested scrollbar.');
          return;
        }
        await page.mouse.click(geometry.x, geometry.y);
        await page.waitForFunction(() => inner.scrollTop > 0);
        assert.equal(await page.evaluate(() => outer.scrollTop), 0);
      });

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
