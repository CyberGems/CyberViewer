'use strict';

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');

const shortcutsSearch = require('../js/shortcuts-search');

describe('shortcuts guide search', () => {
  it('folds accents, case and spacing like the shared settings search', () => {
    assert.deepEqual(shortcutsSearch.tokenize('  CTRL\tShift  control  '), ['ctrl', 'shift', 'control']);
    assert.equal(shortcutsSearch.normalize('  Configuración  de  Teclas  '), 'configuracion de teclas');
    assert.deepEqual(shortcutsSearch.tokenize('   '), []);
  });

  it('matches localized descriptions, headings and chord variants', () => {
    const row = 'Ctrl T Nueva pestaña Ctrl T Ctrl+T Pestañas';
    assert.equal(shortcutsSearch.matches(row, 'pestana'), true);
    assert.equal(shortcutsSearch.matches(row, 'nueva pestaña'), true);
    assert.equal(shortcutsSearch.matches(row, 'ctrl+t'), true);
    assert.equal(shortcutsSearch.matches(row, 'ctrl t'), true);
    assert.equal(shortcutsSearch.matches(row, 'zoom'), false);
    assert.equal(shortcutsSearch.matches(row, 'pestaña pestañas'), true);
  });

  it('shows every row for an empty query and requires all tokens together', () => {
    assert.equal(shortcutsSearch.matches('Ctrl+O Open file', ''), true);
    assert.equal(shortcutsSearch.matches('Ctrl+O Open file', '   '), true);
    assert.equal(shortcutsSearch.matches('Ctrl+O Open file', 'open ctrl'), true);
    assert.equal(shortcutsSearch.matches('Ctrl+O Open file', 'open zoom'), false);
  });
});
