const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');

const { typographyProblems } = require(path.join(__dirname, '..', 'scripts', 'check-i18n.js'));

/** `entries` becomes a catalog object under the `ui` namespace. */
const problems = (code, entries) => typographyProblems(code, { ui: Object.fromEntries(entries) });

describe('typography guard', () => {
  it('flags an Italian particle separated from its word by a space', () => {
    const found = problems('it', [
      ['startup', "All' avvio"],
      ['instances', "aprire un' altra finestra"],
      ['filter', "Filtra l' elenco"]
    ]);
    assert.equal(found.length, 3);
    assert.ok(found.every((item) => item.rule === 'space after an apostrophe'));
  });

  it('accepts Italian elision written without a space', () => {
    assert.deepEqual(problems('it', [['a', "All'avvio"], ['b', "un'altra finestra"]]), []);
  });

  it('accepts the apocope in "un po\'" even though it precedes a word', () => {
    // po' is a truncated "poco", not an elision, so the space is correct.
    assert.deepEqual(problems('it', [['a', "potrebbe volerci un po' e mostrare molti"]]), []);
  });

  it('flags "e\'" used as a substitute for è', () => {
    const found = problems('it', [['a', "La cronologia e' vuota."], ['b', "E' andato a buon fine"]]);
    assert.equal(found.length, 2);
    assert.ok(found.every((item) => item.rule === 'ASCII "e\'" for "è"'));
  });

  it('accepts correctly accented Italian vowels', () => {
    assert.deepEqual(problems('it', [['a', 'La cronologia è vuota.'], ['b', 'È andato a buon fine']]), []);
  });

  it('flags the corrupted sort labels in every language', () => {
    for (const code of ['en', 'es', 'de', 'fr', 'it', 'pt']) {
      const found = problems(code, [
        ['quickAccessSortName', 'Arzyz'],
        ['quickAccessSortNameDescending', 'ZILOGA']
      ]);
      assert.equal(found.length, 2, `${code} should flag both`);
      assert.ok(found.every((item) => item.rule === 'corrupted sort label'));
    }
  });

  it('accepts the A-Z / Z-A sort labels in every language', () => {
    for (const code of ['en', 'es', 'de', 'fr', 'it', 'pt']) {
      assert.deepEqual(
        problems(code, [
          ['quickAccessSortName', 'A–Z'],
          ['quickAccessSortNameDescending', 'Z–A']
        ]),
        [],
        `${code} should accept the labels`
      );
    }
  });

  it('reports an ASCII hyphen in a sort label as its own defect', () => {
    const found = problems('en', [
      ['quickAccessSortName', 'A-Z'],
      ['quickAccessSortNameDescending', 'Z-A']
    ]);
    assert.equal(found.length, 2);
    assert.ok(found.every((item) => item.rule === 'ASCII hyphen in a sort label'));
    assert.match(found[0].hint, /en dash/);
  });

  it('does not apply Italian rules to other languages', () => {
    assert.deepEqual(problems('fr', [['a', "l' autre"]]), []);
    assert.deepEqual(problems('pt', [['a', "d' água"]]), []);
  });

  it('ignores non-string values instead of throwing', () => {
    assert.deepEqual(problems('it', [['a', 42], ['b', null]]), []);
  });
});
