'use strict';

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');

const settingsSearch = require('../js/settings-search');

const ENTRIES = [
  {
    id: 'language',
    label: 'Idioma de la interfaz',
    description: 'Elige el idioma de Configuración.',
    section: 'General',
    tabLabel: 'General',
    options: ['Automático (sistema)', 'English', 'Español']
  },
  {
    id: 'theme',
    label: 'Tema',
    description: 'Interfaz clara con acento de color.',
    section: 'Personalización',
    tabLabel: 'Apariencia',
    options: ['CyberViewer', 'Gris', 'Claro']
  },
  {
    id: 'accent',
    label: 'Color de Acento',
    description: 'Define el color de acento principal. Elige Plata para un gris monocromático.',
    section: 'Personalización',
    tabLabel: 'Apariencia',
    options: ['Cian', 'Rosa', 'Verde', 'Plata']
  },
  {
    id: 'alpha',
    label: 'Fondo de transparencia',
    description: 'Fondo cuadriculado detrás de píxeles transparentes.',
    section: 'Personalización',
    tabLabel: 'Apariencia',
    options: ['Automático (según tema)', 'Cuadriculado oscuro', 'Cuadriculado claro', 'Sin cuadriculado']
  },
  {
    id: 'outline',
    label: 'Delineado de imagen',
    description: 'Mostrar un delineado sutil alrededor de la imagen mostrada.',
    section: 'Personalización',
    tabLabel: 'Apariencia',
    options: []
  }
];

const ids = results => results.map(entry => entry.id);

describe('settings search normalization', () => {
  it('folds accents, case and whitespace', () => {
    assert.equal(settingsSearch.normalize('  Configuración\tAUTO  '), 'configuracion auto');
    assert.equal(settingsSearch.normalize('Parámetros  de  Tema'), 'parametros de tema');
    assert.equal(settingsSearch.normalize(null), '');
    assert.equal(settingsSearch.normalize(undefined), '');
  });

  it('splits normalized queries into unique tokens and treats whitespace as empty', () => {
    assert.deepEqual(settingsSearch.tokenize('  tema   TEMA  Tema '), ['tema']);
    assert.deepEqual(settingsSearch.tokenize('configuracion interfaz configuracion'), ['configuracion', 'interfaz']);
    assert.deepEqual(settingsSearch.tokenize('   \t\n  '), []);
    assert.deepEqual(settingsSearch.search(ENTRIES, '   '), []);
  });
});

describe('settings search matching', () => {
  it('matches labels', () => {
    assert.deepEqual(ids(settingsSearch.search(ENTRIES, 'delineado')), ['outline']);
  });

  it('matches descriptions with accents and case folded', () => {
    assert.deepEqual(ids(settingsSearch.search(ENTRIES, 'CONFIGURACION')), ['language']);
    assert.deepEqual(ids(settingsSearch.search(ENTRIES, 'segun tema')), ['alpha']);
  });

  it('matches section and tab names', () => {
    assert.deepEqual(ids(settingsSearch.search(ENTRIES, 'personalizacion')), ['theme', 'accent', 'alpha', 'outline']);
    assert.deepEqual(ids(settingsSearch.search(ENTRIES, 'apariencia')), ['theme', 'accent', 'alpha', 'outline']);
    assert.deepEqual(ids(settingsSearch.search(ENTRIES, 'general')), ['language']);
  });

  it('matches option labels', () => {
    assert.deepEqual(ids(settingsSearch.search(ENTRIES, 'plata')), ['accent']);
    assert.deepEqual(ids(settingsSearch.search(ENTRIES, 'spanol')), ['language']);
    assert.deepEqual(ids(settingsSearch.search(ENTRIES, 'automatico')), ['language', 'alpha']);
    assert.deepEqual(ids(settingsSearch.search(ENTRIES, 'claro')), ['theme', 'alpha']);
  });

  it('requires every unique token to match the same entry', () => {
    assert.deepEqual(ids(settingsSearch.search(ENTRIES, 'configuracion idioma')), ['language']);
    assert.deepEqual(ids(settingsSearch.search(ENTRIES, 'interfaz claro')), ['theme']);
    assert.deepEqual(settingsSearch.search(ENTRIES, 'tema tema'), settingsSearch.search(ENTRIES, 'tema'));
    assert.deepEqual(ids(settingsSearch.search(ENTRIES, 'idioma delineado')), []);
    assert.deepEqual(ids(settingsSearch.search(ENTRIES, 'apariencia plata')), ['accent']);
  });

  it('returns an empty result for empty, whitespace-only or unknown queries', () => {
    assert.deepEqual(settingsSearch.search(ENTRIES, ''), []);
    assert.deepEqual(settingsSearch.search(ENTRIES, 'zzzzzz'), []);
  });

  it('preserves original order and entry identity', () => {
    const results = settingsSearch.search(ENTRIES, 'personalizacion');
    assert.deepEqual(results.map(entry => entry.id), ['theme', 'accent', 'alpha', 'outline']);
    assert.equal(results[0], ENTRIES[1]);
    assert.equal(results[3], ENTRIES[4]);
  });

  it('returns false from matches for empty queries and reports combined entry text', () => {
    assert.equal(settingsSearch.matches(ENTRIES[0], '   '), false);
    assert.match(settingsSearch.entryText(ENTRIES[0]), /idioma de la interfaz/);
    assert.match(settingsSearch.entryText(ENTRIES[0]), /espanol/);
  });
});
