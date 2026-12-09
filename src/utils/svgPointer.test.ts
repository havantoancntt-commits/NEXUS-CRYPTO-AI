import test from 'node:test';
import assert from 'node:assert/strict';
import { extractPointerClientCoords, getSafeSvgPointerPos } from './svgPointer';

test('extractPointerClientCoords extracts finite coordinates from mouse/pointer and TouchEvent safely', () => {
  assert.deepEqual(extractPointerClientCoords({ clientX: 125.5, clientY: 240 }), {
    clientX: 125.5,
    clientY: 240,
  });

  // TouchEvent has undefined top-level clientX/Y and carries points in touches[0] or changedTouches[0]
  assert.deepEqual(
    extractPointerClientCoords({
      touches: [{ clientX: 88, clientY: 312 }],
    }),
    { clientX: 88, clientY: 312 }
  );

  assert.deepEqual(
    extractPointerClientCoords({
      touches: [],
      changedTouches: [{ clientX: 42, clientY: 199 }],
    }),
    { clientX: 42, clientY: 199 }
  );
});

test('extractPointerClientCoords rejects NaN, Infinity, undefined, and empty TouchEvent objects', () => {
  assert.equal(extractPointerClientCoords(null), null);
  assert.equal(extractPointerClientCoords({}), null);
  assert.equal(extractPointerClientCoords({ clientX: Number.NaN, clientY: 100 }), null);
  assert.equal(extractPointerClientCoords({ clientX: 100, clientY: Number.POSITIVE_INFINITY }), null);
  assert.equal(
    extractPointerClientCoords({
      touches: [{ clientX: undefined, clientY: 50 }],
    }),
    null
  );
});

test('getSafeSvgPointerPos never throws on TouchEvent or missing CTM and scales rect fallback cleanly', () => {
  const fakeRectEl = {
    getBoundingClientRect: () => ({ left: 20, top: 10, width: 200, height: 100 }),
  } as unknown as SVGGraphicsElement;

  const pos = getSafeSvgPointerPos(
    { touches: [{ clientX: 120, clientY: 60 }] },
    fakeRectEl,
    200
  );
  assert.deepEqual(pos, [100, 50]);

  assert.equal(getSafeSvgPointerPos({ clientX: Number.NaN, clientY: 60 }, fakeRectEl, 200), null);
  assert.equal(getSafeSvgPointerPos({ clientX: 120, clientY: 60 }, null, 200), null);
});
