const test = require("node:test");
const assert = require("node:assert/strict");
const { loadCore, plain } = require("./load");

const core = loadCore();

function assertClose(actual, expected) {
  for (const [key, value] of Object.entries(expected)) {
    assert.ok(Math.abs(actual[key] - value) < 1e-9, `${key}: ${actual[key]} != ${value}`);
  }
}

test("clamp keeps a value inside the range", () => {
  assert.equal(core.clamp(5, 0, 1), 1);
  assert.equal(core.clamp(-5, 0, 1), 0);
  assert.equal(core.clamp(0.5, 0, 1), 0.5);
});

test("normalizeCrop rejects missing, non-finite and empty crops", () => {
  assert.equal(core.normalizeCrop(null), null);
  assert.equal(core.normalizeCrop({ x: 0, y: 0, width: 1 }), null);
  assert.equal(core.normalizeCrop({ x: NaN, y: 0, width: 1, height: 1 }), null);
  assert.equal(core.normalizeCrop({ x: 0, y: 0, width: Infinity, height: 1 }), null);
  assert.equal(core.normalizeCrop({ x: 0, y: 0, width: 0, height: 1 }), null);
  assert.equal(core.normalizeCrop({ x: 0, y: 0, width: 1, height: -1 }), null);
});

test("normalizeCrop keeps the crop inside the video", () => {
  assert.deepEqual(plain(core.normalizeCrop({ x: 0.9, y: -1, width: 0.5, height: 2 })),
    { x: 0.5, y: 0, width: 0.5, height: 1 });
  assert.deepEqual(plain(core.normalizeCrop({ x: 0, y: 0, width: 0.001, height: 0.001 })),
    { x: 0, y: 0, width: 0.01, height: 0.01 });
});

test("resizeSelectionCrop moves only the dragged edges", () => {
  const crop = { x: 0.2, y: 0.2, width: 0.4, height: 0.4 };
  assertClose(core.resizeSelectionCrop(crop, "e", 0.1, 0.5), { x: 0.2, y: 0.2, width: 0.5, height: 0.4 });
  assertClose(core.resizeSelectionCrop(crop, "nw", -0.1, -0.1), { x: 0.1, y: 0.1, width: 0.5, height: 0.5 });
  assertClose(core.resizeSelectionCrop(crop, "s", 0, 1), { x: 0.2, y: 0.2, width: 0.4, height: 0.8 });
});

test("resizeSelectionCrop never inverts or leaves the video", () => {
  const crop = { x: 0.2, y: 0.2, width: 0.4, height: 0.4 };
  assertClose(core.resizeSelectionCrop(crop, "w", 0.9, 0), { x: 0.59, width: 0.01 });
  assertClose(core.resizeSelectionCrop(crop, "w", -0.9, 0), { x: 0, width: 0.6 });
  assertClose(core.resizeSelectionCrop(crop, "n", 0, 0.9), { y: 0.59, height: 0.01 });
});

test("resizeSelectionCrop ignores invalid directions and deltas", () => {
  const crop = { x: 0.2, y: 0.2, width: 0.4, height: 0.4 };
  assert.deepEqual(plain(core.resizeSelectionCrop(crop, "up", 0.1, 0.1)), crop);
  assert.deepEqual(plain(core.resizeSelectionCrop(crop, "e", NaN, 0)), crop);
  assert.equal(core.resizeSelectionCrop(null, "e", 0.1, 0), null);
});

test("thumbnail corners and sizes fall back to defaults and cycle", () => {
  assert.equal(core.normalizeThumbnailCorner("top-left"), "top-left");
  assert.equal(core.normalizeThumbnailCorner("middle"), core.DEFAULT_THUMBNAIL_CORNER);
  assert.equal(core.normalizeThumbnailCorner("middle", "top-right"), "top-right");
  const corners = [];
  let corner = "bottom-right";
  for (let i = 0; i < 4; i += 1) corners.push(corner = core.getNextThumbnailCorner(corner));
  assert.deepEqual(corners, ["bottom-left", "top-left", "top-right", "bottom-right"]);
  assert.equal(core.getNextThumbnailCorner("nowhere"), "bottom-left");
  assert.equal(core.normalizeThumbnailSize("huge"), "small");
  assert.deepEqual(["small", "medium", "large"].map(core.getNextThumbnailSize), ["medium", "large", "small"]);
});

test("getThumbnailDimensions keeps the aspect ratio within the preset limits", () => {
  const { width, height } = core.getThumbnailDimensions("small", 16 / 9, 1920, 1080);
  assert.ok(Math.abs(width / height - 16 / 9) < 1e-9);
  assert.ok(width <= 300);
  const large = core.getThumbnailDimensions("large", 16 / 9, 1920, 1080);
  assert.ok(large.width > width);
  assert.ok(large.width <= 580);
  const fallback = core.getThumbnailDimensions("medium", -1, 1000, 1000);
  assert.ok(Math.abs(fallback.width / fallback.height - 16 / 9) < 1e-9);
  const tiny = core.getThumbnailDimensions("small", 16 / 9, 50, 20);
  assert.ok(tiny.width <= 50 + 1e-9 && tiny.height <= 20 + 1e-9);
});

test("getThumbnailLayout keeps thumbnails proportional and distinct in a mini player", () => {
  const viewport = { width: 340, height: 191 };
  const widths = ["small", "medium", "large"].map((size) => {
    const [a, b] = core.getThumbnailLayout([
      { enabled: true, size, aspect: 16 / 9, corner: "bottom-right" },
      { enabled: true, size, aspect: 16 / 9, corner: "bottom-left" }
    ], viewport);
    assert.equal(a.width, b.width);
    return a.width;
  });
  assert.ok(widths[0] <= viewport.width * 0.28 + 1e-9);
  assert.ok(widths[0] < widths[1] && widths[1] < widths[2]);
  assert.ok(widths[2] - widths[1] >= 16);
  widths.forEach((width, index) => assertClose({ width }, { width: [89.06666666666668, 126.4, 154][index] }));
});

test("getThumbnailDimensions keeps the fixed minimums for wide and tall crops in players from 460 px", () => {
  const expected = [
    [436, 235, 4, [[272, 68], [360, 90], [436, 109]]],
    [436, 235, 0.5, [[117.5, 235], [117.5, 235], [117.5, 235]]],
    [596, 325, 4, [[272, 68], [360, 90], [448, 112]]],
    [596, 325, 0.5, [[120, 240], [160, 320], [162.5, 325]]]
  ];
  for (const [availableWidth, availableHeight, aspect, sizes] of expected) {
    core.THUMBNAIL_SIZES.forEach((size, index) => {
      const [width, height] = sizes[index];
      assertClose(core.getThumbnailDimensions(size, aspect, availableWidth, availableHeight), { width, height });
    });
  }
});

test("getThumbnailDimensions shrinks wide and tall crops with the mini player without losing sizes", () => {
  const sizes = (aspect) => core.THUMBNAIL_SIZES
    .map((size) => core.getThumbnailDimensions(size, aspect, 316, 167));
  const wide = sizes(4);
  assert.ok(wide[0].width < wide[1].width && wide[1].width < wide[2].width);
  assert.ok(wide.every(({ height }) => height >= 50));
  for (const tall of sizes(0.5)) assertClose(tall, { width: 83.5, height: 167 });
});

test("getThumbnailLayout places nothing without size or enabled thumbnails", () => {
  const thumbnails = [{ enabled: true, size: "small", aspect: 16 / 9, corner: "bottom-right" }, { enabled: false }];
  assert.deepEqual(plain(core.getThumbnailLayout(thumbnails, { width: 0, height: 500 })), [null, null]);
  assert.deepEqual(plain(core.getThumbnailLayout([{ enabled: false }, { enabled: false }], { width: 800, height: 450 })),
    [null, null]);
});

test("getThumbnailLayout puts a single thumbnail in its corner", () => {
  const thumbnails = [{ enabled: false }, { enabled: true, size: "small", aspect: 16 / 9, corner: "top-left" }];
  const [first, second] = core.getThumbnailLayout(thumbnails, { width: 800, height: 450 });
  assert.equal(first, null);
  assert.equal(second.corner, "top-left");
  assert.equal(second.x, 12);
  assert.equal(second.y, 12);
});

test("getThumbnailLayout keeps two thumbnails in different corners without overlap", () => {
  const thumbnails = [
    { enabled: true, size: "large", aspect: 16 / 9, corner: "bottom-right" },
    { enabled: true, size: "large", aspect: 16 / 9, corner: "bottom-right" }
  ];
  const viewport = { width: 800, height: 450 };
  const [a, b] = core.getThumbnailLayout(thumbnails, viewport);
  assert.notEqual(a.corner, b.corner);
  const overlaps = a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;
  assert.equal(overlaps, false);
  for (const item of [a, b]) {
    assert.ok(item.x >= 0 && item.y >= 0);
    assert.ok(item.x + item.width <= viewport.width && item.y + item.height <= viewport.height);
  }
});

test("getThumbnailLayout keeps the anchor corner and skips the requested corner", () => {
  const thumbnails = [
    { enabled: true, size: "small", aspect: 16 / 9, corner: "bottom-right" },
    { enabled: true, size: "small", aspect: 16 / 9, corner: "bottom-left" }
  ];
  const [a, b] = core.getThumbnailLayout(thumbnails, { width: 1200, height: 700 },
    { anchor: 0, anchorCorner: "top-right", skipCorner: "bottom-left" });
  assert.equal(a.corner, "top-right");
  assert.notEqual(b.corner, "bottom-left");
  assert.notEqual(b.corner, "top-right");
});
