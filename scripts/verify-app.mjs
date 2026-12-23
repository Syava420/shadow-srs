import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const ts = require('typescript');
const tsFsrs = require('ts-fsrs');

const ROOT = process.cwd();
const DATA_PATH = path.join(ROOT, 'src/data/live-speedy-100.json');
const AUDIO_DIR = path.join(ROOT, 'public/audio');
const OUT_DIR = path.join(ROOT, 'out');

// Lightweight TypeScript module loader to unit-test real app code with zero extra deps
const moduleCache = new Map();
function loadTsModule(relPath) {
  const fullPath = path.resolve(ROOT, relPath);
  if (moduleCache.has(fullPath)) return moduleCache.get(fullPath);

  const source = fs.readFileSync(fullPath, 'utf8');
  const transpiled = ts.transpileModule(source, {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2020,
      esModuleInterop: true,
    },
    fileName: fullPath,
  }).outputText;

  const mod = { exports: {} };
  moduleCache.set(fullPath, mod.exports);

  const customRequire = (spec) => {
    if (spec === 'ts-fsrs') return tsFsrs;
    if (spec === '@/types') return {};
    if (spec.startsWith('@/')) {
      const target = path.join('src', spec.slice(2)) + '.ts';
      return loadTsModule(target);
    }
    if (spec.startsWith('./') || spec.startsWith('../')) {
      const dir = path.dirname(fullPath);
      const resolved = path.resolve(dir, spec);
      const tsFile = fs.existsSync(resolved + '.ts') ? resolved + '.ts' : resolved;
      return loadTsModule(path.relative(ROOT, tsFile));
    }
    return require(spec);
  };

  const wrapped = vm.runInThisContext(
    `(function(require, module, exports) { ${transpiled}\n})`,
    { filename: fullPath }
  );
  wrapped(customRequire, mod, mod.exports);
  moduleCache.set(fullPath, mod.exports);
  return mod.exports;
}

const checks = [];
function test(name, fn) {
  try {
    fn();
    checks.push({ name, ok: true });
    console.log(`PASS: ${name}`);
  } catch (err) {
    checks.push({ name, ok: false, err });
    console.error(`FAIL: ${name}\n  -> ${err?.message || err}`);
  }
}

// 1. Validate LiveSpeedy 100-word deck data
test('live-speedy-100.json has 100 unique complete cards', () => {
  const data = JSON.parse(fs.readFileSync(DATA_PATH, 'utf8'));
  assert.ok(data.folder?.id && data.folder?.name, 'Missing folder metadata');
  assert.ok(data.deck?.id && data.deck?.name, 'Missing deck metadata');
  assert.equal(data.cards.length, 100, `Expected 100 cards, got ${data.cards.length}`);

  const ids = new Set();
  const backs = new Set();
  const fronts = new Set();

  for (const c of data.cards) {
    assert.ok(c.id && c.deckId === data.deck.id, `Invalid id/deckId: ${JSON.stringify(c)}`);
    assert.ok(c.front?.trim(), `Empty front on ${c.id}`);
    assert.ok(c.back?.trim(), `Empty back on ${c.id}`);
    assert.ok(c.transcription?.trim(), `Empty transcription on ${c.id}`);
    assert.ok(c.gloss?.trim(), `Empty gloss on ${c.id}`);
    assert.ok(c.audioUrl?.startsWith('./audio/') && c.audioUrl.endsWith('.mp3'), `Bad audioUrl on ${c.id}: ${c.audioUrl}`);

    assert.ok(!ids.has(c.id), `Duplicate id: ${c.id}`);
    assert.ok(!backs.has(c.back.trim().toLowerCase()), `Duplicate back: ${c.back}`);
    assert.ok(!fronts.has(c.front.trim().toLowerCase()), `Duplicate front: ${c.front}`);

    ids.add(c.id);
    backs.add(c.back.trim().toLowerCase());
    fronts.add(c.front.trim().toLowerCase());
  }
});

// 2. Validate all 100 MP3 audio files
test('public/audio contains 100 valid non-empty MP3 files', () => {
  const data = JSON.parse(fs.readFileSync(DATA_PATH, 'utf8'));
  for (const c of data.cards) {
    const filePath = path.join(ROOT, 'public', c.audioUrl.replace(/^\.\//, ''));
    assert.ok(fs.existsSync(filePath), `Missing MP3: ${filePath}`);
    const buf = fs.readFileSync(filePath);
    assert.ok(buf.length > 2000, `MP3 too small (${buf.length}B): ${filePath}`);
    const isMp3 = buf[0] === 0xff || buf.slice(0, 3).toString() === 'ID3';
    assert.ok(isMp3, `Invalid MP3 header in ${filePath}`);
  }
  const files = fs.readdirSync(AUDIO_DIR).filter((f) => f.endsWith('.mp3'));
  assert.equal(files.length, 100, `Expected 100 MP3 files in public/audio, found ${files.length}`);
});

// 3. Unit-test real src/lib/fsrs.ts and src/lib/date-utils.ts
const dateUtils = loadTsModule('src/lib/date-utils.ts');
const fsrsLib = loadTsModule('src/lib/fsrs.ts');
const parserLib = loadTsModule('src/lib/parser.ts');

test('scheduleCardReview remembers and forgets properly', () => {
  const fresh = {
    id: 't1',
    deckId: 'd1',
    front: 'привет',
    back: 'hello',
    fsrsCard: fsrsLib.createNewFSRSCard(),
    createdAt: Date.now(),
  };

  assert.equal(fsrsLib.isCardNew(fresh), true);
  assert.equal(fsrsLib.isCardDue(fresh), false);

  const remembered = fsrsLib.scheduleCardReview(fresh, true, 5);
  assert.equal(fsrsLib.isCardNew(remembered), false);
  assert.equal(fsrsLib.isCardDue(remembered), false, 'Remembered card should be scheduled in the future');
  assert.ok(new Date(remembered.fsrsCard.due).getTime() > Date.now());
  assert.equal(remembered.timeSpentSeconds, 5);

  const forgotten = fsrsLib.scheduleCardReview(fresh, false, 4);
  assert.equal(fsrsLib.isCardNew(forgotten), false);
  assert.equal(fsrsLib.isCardDue(forgotten), true, 'Forgotten card must remain due right now');
});

test('corrupted due: {} does not crash or silently trap a non-new card', () => {
  const corrupted = {
    id: 'c1',
    deckId: 'd1',
    front: 'тест',
    back: 'test',
    fsrsCard: {
      ...fsrsLib.createNewFSRSCard(),
      state: tsFsrs.State.Review,
      reps: 5,
      lapses: 1,
      stability: 3,
      difficulty: 5,
      due: {}, // corrupted legacy serialized value
      last_review: {},
    },
    createdAt: Date.now(),
  };

  assert.equal(fsrsLib.isCardDue(corrupted), true, 'Corrupted due must fall back to due=true');
  const r = fsrsLib.calculateRetrievability(corrupted);
  assert.ok(Number.isFinite(r) && r >= 0 && r <= 100, `Retrievability should be valid number, got ${r}`);
  const interval = fsrsLib.getNextIntervalText(corrupted, true);
  assert.ok(typeof interval === 'string' && interval.length > 0);
  const updated = fsrsLib.scheduleCardReview(corrupted, true, 3);
  assert.ok(!Number.isNaN(new Date(updated.fsrsCard.due).getTime()), 'Rescheduled due must be valid Date');
});

test('wasFirstStudiedToday counts new card even after forgetting once today', () => {
  const todayStr = dateUtils.getLocalDateString();
  const fresh = {
    id: 'n1',
    deckId: 'd1',
    front: 'бро',
    back: 'bro',
    fsrsCard: fsrsLib.createNewFSRSCard(),
    createdAt: Date.now(),
  };

  // Forget first, then recall in same session
  const afterForget = fsrsLib.scheduleCardReview(fresh, false, 3);
  assert.equal(fsrsLib.wasFirstStudiedToday(afterForget, todayStr), true);

  const afterRecall = fsrsLib.scheduleCardReview(afterForget, true, 3);
  assert.equal(afterRecall.fsrsCard.reps, 2);
  assert.equal(
    fsrsLib.wasFirstStudiedToday(afterRecall, todayStr),
    true,
    'Card forgotten once and recalled same day must still count as learned today'
  );

  // Yesterday's card must NOT count as today
  const oldCard = {
    ...afterRecall,
    lastStudiedAt: Date.now() - 2 * 24 * 60 * 60 * 1000,
  };
  assert.equal(fsrsLib.wasFirstStudiedToday(oldCard, todayStr), false);
});

test('evaluateStageReadiness covers all 4 stages accurately', () => {
  const makeCard = (idx, state, stability, lapses = 0) => ({
    id: `m-${idx}`,
    deckId: 'deck-test',
    front: `ru-${idx}`,
    back: `en-${idx}`,
    fsrsCard: {
      ...fsrsLib.createNewFSRSCard(),
      state,
      stability,
      reps: state === tsFsrs.State.New ? 0 : 4,
      lapses,
      due: new Date(Date.now() + 86400000),
    },
    createdAt: Date.now(),
  });

  // 1. learning (still has new cards)
  const learningCards = [
    ...Array.from({ length: 90 }, (_, i) => makeCard(i, tsFsrs.State.Review, 15, 0)),
    ...Array.from({ length: 10 }, (_, i) => makeCard(90 + i, tsFsrs.State.New, 0, 0)),
  ];
  const rLearning = fsrsLib.evaluateStageReadiness(learningCards, 'deck-test', 'Test');
  assert.equal(rLearning.stage, 'learning');
  assert.equal(rLearning.isReadyForNextPack, false);

  // 2. consolidating (0 new, < 85 mastered)
  const consolidatingCards = [
    ...Array.from({ length: 60 }, (_, i) => makeCard(i, tsFsrs.State.Review, 15, 0)),
    ...Array.from({ length: 40 }, (_, i) => makeCard(60 + i, tsFsrs.State.Review, 2, 0)),
  ];
  const rConsolidating = fsrsLib.evaluateStageReadiness(consolidatingCards, 'deck-test', 'Test');
  assert.equal(rConsolidating.stage, 'consolidating');
  assert.equal(rConsolidating.isReadyForNextPack, false);

  // 3. fixing_weak (0 new, >= 85 mastered, > 5 weak difficult)
  const fixingWeakCards = [
    ...Array.from({ length: 86 }, (_, i) => makeCard(i, tsFsrs.State.Review, 15, 0)),
    ...Array.from({ length: 6 }, (_, i) => makeCard(86 + i, tsFsrs.State.Review, 2, 4)),
    ...Array.from({ length: 8 }, (_, i) => makeCard(92 + i, tsFsrs.State.Review, 3, 0)),
  ];
  const rFixing = fsrsLib.evaluateStageReadiness(fixingWeakCards, 'deck-test', 'Test');
  assert.equal(rFixing.stage, 'fixing_weak');
  assert.equal(rFixing.isReadyForNextPack, false);

  // 4. ready (0 new, >= 85 mastered, <= 5 weak difficult)
  const readyCards = [
    ...Array.from({ length: 85 }, (_, i) => makeCard(i, tsFsrs.State.Review, 12, 0)),
    ...Array.from({ length: 3 }, (_, i) => makeCard(85 + i, tsFsrs.State.Review, 2, 4)),
    ...Array.from({ length: 12 }, (_, i) => makeCard(88 + i, tsFsrs.State.Review, 4, 0)),
  ];
  const rReady = fsrsLib.evaluateStageReadiness(readyCards, 'deck-test', 'Test');
  assert.equal(rReady.stage, 'ready');
  assert.equal(rReady.isReadyForNextPack, true);
});

test('parser handles dash, tab, colon, and reversed language order', () => {
  const input = [
    'Improve - Улучшать',
    'Стойкость\tResilience',
    '1. Clutch: затащить в конце',
  ].join('\n');
  const parsed = parserLib.parsePastedText(input);
  assert.equal(parsed.length, 3);
  assert.equal(parsed[0].back, 'Improve');
  assert.equal(parsed[0].front, 'Улучшать');
  assert.equal(parsed[1].back, 'Resilience');
  assert.equal(parsed[1].front, 'Стойкость');
  assert.equal(parsed[2].back, 'Clutch');
  assert.equal(parsed[2].front, 'затащить в конце');
});

// 4. Validate static export out/ when present
if (fs.existsSync(OUT_DIR)) {
  test('out/ static export bundle is complete with 100 MP3s', () => {
    for (const reqFile of ['index.html', '.nojekyll', 'manifest.json', 'sw.js', 'icon-192.png', 'icon-512.png']) {
      assert.ok(fs.existsSync(path.join(OUT_DIR, reqFile)), `Missing out/${reqFile}`);
    }
    const outMp3s = fs.readdirSync(path.join(OUT_DIR, 'audio')).filter((f) => f.endsWith('.mp3'));
    assert.equal(outMp3s.length, 100, `Expected 100 MP3s in out/audio, got ${outMp3s.length}`);
  });
}

const failed = checks.filter((c) => !c.ok);
console.log(`\nSummary: ${checks.length - failed.length}/${checks.length} passed`);
if (failed.length > 0) process.exit(1);
