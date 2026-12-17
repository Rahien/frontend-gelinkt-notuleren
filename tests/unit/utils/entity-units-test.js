import { module, test } from 'qunit';

import {
  buildEntityUnits,
  findUnitsAtOffset,
  getUnitSpans,
  MANDATARIS_TYPE,
  MANDAAT_HOLDS,
  MANDAAT_PERSON,
} from 'frontend-gelinkt-notuleren/utils/entity-units';

const MANDAAT_TYPE = 'http://data.vlaanderen.be/ns/mandaat#Mandaat';
const PERSON_TYPE = 'http://xmlns.com/foaf/0.1/Person';
const PUBLIC_SERVICE_TYPE =
  'https://data.vlaanderen.be/doc/implementatiemodel/ipdc-lpdc/ontwerpstandaard/2024-01-11#PublicService';
const CONTACT_POINT_TYPE = 'http://schema.org/ContactPoint';

function suggestion(id, type, start, end, entityText, relations = []) {
  return { id, type, start, end, entityText, relations };
}

module('Unit | Utils | entity-units', function () {
  test('a mandataris groups its mandaat and persoon', function (assert) {
    const mandaat = suggestion('N1', MANDAAT_TYPE, 0, 8, 'Schepen');
    const mandataris = suggestion(
      'N2',
      MANDATARIS_TYPE,
      0,
      19,
      'Schepen Robin Gouwy',
      [
        {
          predicate: MANDAAT_HOLDS,
          object: { entityId: 'N1' },
        },
        {
          predicate: MANDAAT_PERSON,
          object: { entityId: 'N3' },
        },
      ],
    );
    const persoon = suggestion('N3', PERSON_TYPE, 9, 19, 'Robin Gouwy');

    const units = buildEntityUnits([mandaat, mandataris, persoon]);

    assert.equal(units.length, 1);
    assert.equal(units[0].root, mandataris);
    assert.deepEqual(
      units[0].members.map(({ suggestion, role }) => [suggestion.id, role]),
      [
        ['N1', 'mandaat'],
        ['N3', 'persoon'],
      ],
    );
  });

  test('a mandataris response with null relation target fields groups its members', function (assert) {
    // The extraction service serializes unused relation target fields as null. The
    // mandataris relation must still resolve, and the unit must wrap both members.
    const persoon = suggestion('N1', PERSON_TYPE, 9, 21, 'Robin Gouwy');
    const mandaat = suggestion('N2', MANDAAT_TYPE, 0, 8, 'raadslid');
    const mandataris = suggestion(
      'N3',
      MANDATARIS_TYPE,
      0,
      21,
      'raadslid Robin Gouwy',
      [
        {
          predicate: MANDAAT_HOLDS,
          object: {
            entityId: 'N2',
            uri: null,
            start: null,
            end: null,
            entityText: null,
          },
        },
        {
          predicate: MANDAAT_PERSON,
          object: {
            entityId: 'N1',
            uri: null,
            start: null,
            end: null,
            entityText: null,
          },
        },
      ],
    );

    const units = buildEntityUnits([persoon, mandaat, mandataris]);

    assert.equal(units.length, 1);
    assert.equal(units[0].root, mandataris);
    assert.deepEqual(
      units[0].members.map(({ suggestion, role }) => [suggestion.id, role]),
      [
        ['N2', 'mandaat'],
        ['N1', 'persoon'],
      ],
    );
    const spans = getUnitSpans(units[0]);
    const mandaatSpan = spans.find(({ role }) => role === 'mandaat');
    const persoonSpan = spans.find(({ role }) => role === 'persoon');
    assert.ok(mandaatSpan.end <= persoonSpan.start);
    assert.equal(spans.find(({ role }) => role === 'root').end, 21);
  });

  test('only mandataris groups suggestions; other relations stay separate', function (assert) {
    const contactPoint = suggestion(
      'N1',
      CONTACT_POINT_TYPE,
      10,
      25,
      'contact@example.org',
    );
    const publicService = suggestion(
      'N2',
      PUBLIC_SERVICE_TYPE,
      0,
      25,
      'Een publieke dienst',
      [
        {
          predicate: 'http://data.europa.eu/m8g/hasContactPoint',
          object: { entityId: 'N1' },
        },
      ],
    );

    const units = buildEntityUnits([contactPoint, publicService]);

    assert.equal(units.length, 2);
    assert.deepEqual(
      units.map(({ root }) => root.id),
      ['N1', 'N2'],
    );
    assert.deepEqual(
      units.map(({ members }) => members.length),
      [0, 0],
    );
  });

  test('a member before the mandataris is still claimed by it', function (assert) {
    const persoon = suggestion('N1', PERSON_TYPE, 9, 19, 'Robin Gouwy');
    const mandataris = suggestion(
      'N2',
      MANDATARIS_TYPE,
      0,
      19,
      'Schepen Robin Gouwy',
      [
        {
          predicate: MANDAAT_PERSON,
          object: { entityId: 'N1' },
        },
      ],
    );

    const units = buildEntityUnits([persoon, mandataris]);

    assert.equal(units.length, 1);
    assert.equal(units[0].root, mandataris);
    assert.equal(units[0].members.length, 1);
    assert.equal(units[0].members[0].suggestion, persoon);
  });

  test('a relation to a missing suggestion leaves a standalone mandataris', function (assert) {
    const mandataris = suggestion(
      'N1',
      MANDATARIS_TYPE,
      0,
      19,
      'Schepen Robin Gouwy',
      [
        {
          predicate: MANDAAT_HOLDS,
          object: { entityId: 'N404' },
        },
      ],
    );

    const units = buildEntityUnits([mandataris]);

    assert.equal(units.length, 1);
    assert.equal(units[0].root, mandataris);
    assert.equal(units[0].members.length, 0);
    assert.equal(units[0].relations.length, 1);
  });

  test('findUnitsAtOffset returns overlapping units innermost first', function (assert) {
    const outer = suggestion(
      'N1',
      PUBLIC_SERVICE_TYPE,
      0,
      25,
      'Een publieke dienst',
    );
    const inner = suggestion('N2', CONTACT_POINT_TYPE, 4, 15, 'publieke');
    const units = buildEntityUnits([outer, inner]);

    const matches = findUnitsAtOffset(units, 6);

    assert.deepEqual(
      matches.map(({ root }) => root.id),
      ['N2', 'N1'],
    );
    assert.deepEqual(
      findUnitsAtOffset(units, 24).map(({ root }) => root.id),
      ['N1'],
    );
    assert.deepEqual(findUnitsAtOffset(units, 30), []);
  });

  test('findUnitsAtOffset finds a unit through a member span outside its root', function (assert) {
    const mandataris = suggestion(
      'N1',
      MANDATARIS_TYPE,
      0,
      19,
      'Schepen Robin Gouwy',
      [
        {
          predicate: MANDAAT_PERSON,
          object: { entityId: 'N2' },
        },
      ],
    );
    const persoon = suggestion('N2', PERSON_TYPE, 40, 50, 'Robin Gouwy');
    const units = buildEntityUnits([mandataris, persoon]);

    assert.equal(units.length, 1);
    assert.deepEqual(
      findUnitsAtOffset(units, 45).map(({ root }) => root.id),
      ['N1'],
    );
  });
});
