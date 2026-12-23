import assert from 'node:assert/strict';
import test from 'node:test';
import { MAX_ROUTE_NODES, validateRoute } from '../packages/domain/route-validation.mjs';
import { createMapPageVariant, createRouteMapPages, MAX_PAGE_NODES, pawPlacement } from '../packages/map-layout/index.mjs';

const terrains = ['grassland', 'snow', 'ocean', 'desert', 'river-valley', 'volcanic-belt', 'forest', 'yardang', 'cavern'];

function routeWithLessons(sizes, id = 'map-lesson-layout') {
  return validateRoute({
    format: 'vibe-improve.route', schemaVersion: 1, id, revision: 1,
    title: 'Learning route', locale: 'en', sourceLanguage: 'en',
    chapters: sizes.map((size, index) => ({
      id: `chapter-${index + 1}`, title: `Chapter ${index + 1}`,
      nodes: Array.from({ length: size }, (_, lesson) => ({
        id: `lesson-${index + 1}-${lesson + 1}`, title: `Lesson ${lesson + 1}`,
        objectives: [{ id: 'goal', description: 'Learn the material' }], prerequisites: [], estimatedMinutes: 15,
      })),
    })),
  });
}

const markerCounts = pages => pages.map(page => page.totalChapters + page.totalLessons);

test('short routes use one page and balanced cuts keep chapter landmarks and first lessons together', () => {
  assert.deepEqual(markerCounts(createRouteMapPages(routeWithLessons([1]))), [2]);
  const short = createRouteMapPages(routeWithLessons([9]));
  assert.deepEqual(short.map(({ themeId, totalChapters, totalLessons }) => [themeId, totalChapters, totalLessons]), [
    ['grassland', 1, 9],
  ]);
  const wholeChapters = createRouteMapPages(routeWithLessons([7, 8]));
  assert.deepEqual(markerCounts(wholeChapters), [8, 9]);
  assert(wholeChapters.every(page => !page.continuation));
  assert(createRouteMapPages(routeWithLessons([7, 9])).every(page => page.nodes.length <= MAX_PAGE_NODES));
  assert.deepEqual(markerCounts(createRouteMapPages(routeWithLessons(Array(9).fill(1)))), [10, 8]);
});

test('near-even page breaks preserve whole chapters and avoid an isolated final lesson', () => {
  for (const sizes of [[7, 5], [5, 7]]) {
    const pages = createRouteMapPages(routeWithLessons(sizes));
    assert.deepEqual(markerCounts(pages), sizes.map(size => size + 1));
    assert.ok(pages.every(page => !page.continuation && !page.continuesToNextPage));
  }
  const split = createRouteMapPages(routeWithLessons([10, 7]));
  assert.deepEqual(markerCounts(split), [9, 10]);
  assert.equal(split[1].continuedChapter.firstLesson, 9);
  assert.equal(split[1].continuedChapter.lastLesson, 10);
});

test('the next page picks up across the right edge at the same height, including alternate layouts', () => {
  for (const sizes of [[4, 3, 4, 3], [8, 1, 2], [40], Array(15).fill(1)]) {
    const pages = createRouteMapPages(routeWithLessons(sizes));
    for (const [index, page] of pages.slice(1).entries()) {
      const previous = pages[index], last = previous.nodes.at(-1), first = page.nodes[0];
      assert.ok(last.x > 1050 && first.x <= 370);
      assert.ok(Math.abs(last.y - first.y) < 60);
      assert.equal(previous.continuesToNextPage, page.continuation);
      if (page.continuation) {
        assert.equal(first.chapter, last.chapter);
        assert.equal(first.lesson, last.lesson + 1);
      } else {
        assert.equal(first.kind, 'chapter');
        assert.equal(first.chapter, last.chapter + 1);
      }
      const alternate = createMapPageVariant(page, 1);
      if (alternate) assert.ok(Math.abs(last.y - alternate.nodes[0].y) < 60);
    }
  }
});

test('short terminal trails fit three landmarks and their flag in either direction', () => {
  const directions = new Set();
  for (const sizes of [[1, 1, 2], [1, 2, 1], [2, 1, 1]]) {
    for (const seed of [0, 1]) {
      const [page] = createRouteMapPages(routeWithLessons(sizes, 'compact-landmarks-' + seed));
      directions.add(page.nodes[0].y < page.nodes.at(-1).y);
      assert.equal(page.nodes.length, 7);
      assert.ok(page.spacing >= 125);
      assert.ok(page.finish.x > page.nodes.at(-1).x);
      for (const path of page.paths) assert.ok(path.start.x <= path.end.x);
    }
  }
  assert.equal(directions.size, 2);
});

test('38 lessons span four balanced pages and use only the terrains required by density', () => {
  const oneChapter = createRouteMapPages(routeWithLessons([38]));
  assert.deepEqual(markerCounts(oneChapter), [10, 10, 10, 9]);
  assert.deepEqual(oneChapter.map(page => page.themeId), terrains.slice(0, 4));

  const sevenChapters = createRouteMapPages(routeWithLessons([4, 5, 6, 6, 6, 5, 6]));
  assert.deepEqual(markerCounts(sevenChapters), [9, 9, 9, 9, 9]);
});

test('chapter-aware cuts keep dense pages within eight to ten markers', () => {
  const pages = createRouteMapPages(routeWithLessons([8, 43, 46]));
  assert.equal(pages.length, 11);
  assert(markerCounts(pages).every(count => count >= 8 && count <= MAX_PAGE_NODES));
});

test('three pages fit fifteen chapter landmarks with their first lessons', () => {
  const pages = createRouteMapPages(routeWithLessons(Array(15).fill(1)));
  assert.deepEqual(pages.map(page => page.totalChapters), [5, 5, 5]);
  assert(pages.every(page => page.nodes.length === MAX_PAGE_NODES && !page.continuation && !page.continuesToNextPage));
});

test('a 40-lesson chapter balances its five pages and continues without duplicate nodes', () => {
  const route = routeWithLessons([40]);
  const pages = createRouteMapPages(route);
  const originalIds = route.chapters[0].nodes.map(node => node.id);
  assert.deepEqual(markerCounts(pages), [9, 8, 8, 8, 8]);
  assert.deepEqual(pages.map(page => page.themeId), terrains.slice(0, 5));
  assert.deepEqual(pages.flatMap(page => page.lessonIds), originalIds);
  assert.equal(pages.reduce((total, page) => total + page.totalChapters, 0), 1);
  let consumedLessons = 0;
  for (const page of pages) {
    assert.equal(page.continuesToNextPage, page.pageNumber < pages.length);
    if (page.pageIndex) {
      assert.deepEqual(page.continuedChapter, {
        id: 'chapter-1', title: 'Chapter 1', number: 1,
        firstLesson: consumedLessons + 1, lastLesson: consumedLessons + page.totalLessons,
      });
    } else {
      assert.equal(page.continuedChapter, null);
    }
    consumedLessons += page.totalLessons;
  }
});

test('maximum validated lesson and chapter counts produce bounded, ordered pages and repeat terrains after nine', () => {
  const sizes = Array.from({ length: 24 }, (_, index) => index < 8 ? 22 : 21);
  const route = routeWithLessons(sizes, 'maximum-map-route');
  assert.equal(sizes.reduce((sum, count) => sum + count, 0), MAX_ROUTE_NODES);
  const pages = createRouteMapPages(route);
  assert(pages.length <= Math.ceil((MAX_ROUTE_NODES + sizes.length) / MAX_PAGE_NODES) + 1);
  assert.deepEqual(pages.flatMap(page => page.lessonIds), route.chapters.flatMap(chapter => chapter.nodes.map(node => node.id)));
  assert.deepEqual(pages.slice(0, 10).map(page => page.themeId), [...terrains, terrains[0]]);
  assert(pages.every(page => page.totalChapters + page.totalLessons <= MAX_PAGE_NODES && page.totalLessons > 0));
  assert.equal(pages.reduce((total, page) => total + page.totalChapters, 0), sizes.length);

  const lastPage = pages.at(-1);
  const lastNodes = lastPage.nodes;
  assert(lastNodes.every(node => Number.isFinite(node.x) && Number.isFinite(node.y)));
  assert.strictEqual(lastPage.nodes, lastNodes);
  assert.deepEqual(createRouteMapPages(route).at(-1).nodes, lastNodes);
});

test('chapter and lesson IDs that match remain distinct along the trail', () => {
  const route = routeWithLessons([2]);
  route.chapters[0].nodes[0].id = route.chapters[0].id;
  validateRoute(route);
  const [page] = createRouteMapPages(route);
  const [chapter, lesson] = page.nodes;
  assert.equal(chapter.id, lesson.id);
  assert.notEqual(chapter.key, lesson.key);
  assert.equal(page.paths[0].from, chapter.key);
  assert(page.paths.some(path => path.to === lesson.key));
  assert(page.paths.some(path => path.from === lesson.key));
  assert(Number.isFinite(pawPlacement(page, lesson).angle));
});

test('every page begins at a left corner and its last learning marker ends on the opposite vertical side', () => {
  const starts = new Set();
  const variants = [
    ...Array.from({length: 20}, (_, count) => [count + 1]),
    [4, 5, 6, 6, 6, 5, 6], Array(20).fill(5), Array(24).fill(1),
  ];
  for (const [index, sizes] of variants.entries()) {
    const pages = createRouteMapPages(routeWithLessons(sizes, 'opposed-corners-' + index));
    for (const page of pages) {
      const first = page.nodes[0], last = page.nodes.at(-1);
      assert.ok(page.nodes.length >= 2);
      assert.ok(first.x <= 370 && first.x < last.x);
      const upper = first.y <= 410 && last.y >= 660;
      const lower = first.y >= 660 && last.y <= 410;
      assert.ok(upper || lower, `${sizes} / page ${page.pageNumber}: ${first.y} -> ${last.y}`);
      starts.add(upper ? 'upper' : 'lower');
      assert.ok(page.spacing >= 125 - .01);
      if (page.compact) for (const path of page.paths) {
        assert.ok(path.start.x <= path.control1.x && path.control1.x <= path.control2.x && path.control2.x <= path.end.x);
      }
      if (page.finish) assert.ok(page.finish.x > last.x, 'The flag continues forward after the final lesson');
    }
  }
  assert.deepEqual([...starts].sort(), ['lower', 'upper']);
});
