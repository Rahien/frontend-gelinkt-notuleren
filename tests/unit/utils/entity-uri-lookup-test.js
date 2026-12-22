import { module, test } from 'qunit';

import {
  buildEntityLookupQuery,
  buildEntityUriVerificationQuery,
  buildMandatarisLookupQuery,
  clearEntityUriLookupCache,
  isValidEntityUri,
  lookupEntityUri,
  lookupMandatarisUri,
  PERSON_TYPE,
  rankEntityUriCandidates,
  verifyEntityUri,
} from 'frontend-gelinkt-notuleren/utils/entity-uri-lookup';
import { MANDATARIS_TYPE } from 'frontend-gelinkt-notuleren/utils/entity-units';

const ORGANISATION_TYPE = 'http://www.w3.org/ns/org#Organization';
const MANDAAT_TYPE = 'http://data.vlaanderen.be/ns/mandaat#Mandaat';
const BESTUURSORGAAN_TYPE =
  'http://data.vlaanderen.be/ns/besluit#Bestuursorgaan';
const UNIT_URI = 'https://example.org/bestuurseenheden/1';
const MANDAAT_URI = 'https://example.org/mandaten/1';
const PERSOON_URI = 'https://example.org/personen/1';

function binding(uri, values = {}) {
  return {
    uri: { value: uri },
    ...Object.fromEntries(
      Object.entries(values).map(([key, value]) => [key, { value }]),
    ),
  };
}

function stubFetch(responses) {
  const originalFetch = globalThis.fetch;
  const calls = [];
  globalThis.fetch = async (endpoint, init) => {
    calls.push({ endpoint, body: init?.body });
    const response = responses[calls.length - 1] ?? {
      results: { bindings: [] },
    };
    return {
      ok: true,
      json: async () => response,
    };
  };
  return {
    calls,
    restore() {
      globalThis.fetch = originalFetch;
    },
  };
}

module('Unit | Utils | entity-uri-lookup', function (hooks) {
  hooks.afterEach(function () {
    clearEntityUriLookupCache();
  });

  test('person lookup restricts person types and current unit and uses name parts', function (assert) {
    const query = buildEntityLookupQuery(PERSON_TYPE, 'Robin Gouwy', {
      administrativeUnitUri: UNIT_URI,
    });

    assert.ok(query.includes('VALUES ?actualType'));
    assert.ok(query.includes('foaf:Person'));
    assert.ok(query.includes('person:Persoon'));
    assert.ok(query.includes('persoon:Persoon'));
    assert.ok(query.includes('?uri a ?actualType .'));
    assert.ok(
      query.includes('?mandataris mandaat:isBestuurlijkeAliasVan ?uri .'),
    );
    assert.ok(
      query.includes(
        `?mandataris org:holds / ^org:hasPost / mandaat:isTijdspecialisatieVan? / besluit:bestuurt <${UNIT_URI}> .`,
      ),
    );
    assert.ok(query.includes('?givenName bif:contains """\'robin\'""" .'));
    assert.ok(query.includes('?familyName bif:contains """\'gouwy\'""" .'));
    assert.ok(query.includes('?givenName bif:contains """\'gouwy\'""" .'));
    assert.ok(query.includes('?familyName bif:contains """\'robin\'""" .'));
    assert.ok(query.includes('<http://xmlns.com/foaf/0.1/firstName>'));
    assert.ok(query.includes('<http://xmlns.com/foaf/0.1/familyName>'));
    assert.ok(
      query.includes(
        '<http://data.vlaanderen.be/ns/persoon#gebruikteVoornaam>',
      ),
    );
    assert.ok(
      query.includes(
        'SELECT DISTINCT ?uri ?givenName ?familyName ?fullName ?actualType WHERE {',
      ),
    );
    assert.ok(query.includes('?uri foaf:name ?fullName .'));
    assert.ok(query.includes('?fullName bif:contains """\'robin gouwy\'""" .'));
    assert.notOk(query.includes('LCASE(STR('));
  });

  test('single-token person lookup assumes a family name', function (assert) {
    const query = buildEntityLookupQuery(PERSON_TYPE, 'Gouwy', {
      administrativeUnitUri: UNIT_URI,
    });

    assert.ok(query.includes('?familyName bif:contains """\'gouwy\'""" .'));
    assert.notOk(query.includes('VALUES (?givenToken ?familyToken)'));
    assert.ok(query.includes('<http://xmlns.com/foaf/0.1/familyName>'));
    assert.notOk(query.includes('<http://xmlns.com/foaf/0.1/firstName>'));
    assert.notOk(query.includes('foaf:name'));
    assert.notOk(query.includes('LCASE(STR('));
  });

  test('non-person lookup does not tokenize or restrict the type', function (assert) {
    const query = buildEntityLookupQuery(ORGANISATION_TYPE, 'Stad Gent');

    assert.ok(query.includes('?uri a ?actualType .'));
    assert.notOk(query.includes(`a <${ORGANISATION_TYPE}>`));
    assert.ok(
      query.includes('VALUES ?p { skos:prefLabel rdfs:label dct:title }'),
    );
    assert.ok(query.includes('?uri ?p ?label .'));
    assert.notOk(query.includes('skos:prefLabel|rdfs:label|dct:title'));
    assert.notOk(query.includes('org:role'));
    assert.ok(query.includes('?label bif:contains """\'stad gent\'""" .'));
    assert.notOk(query.includes('LCASE(STR('));
    assert.notOk(query.includes('givenToken'));
    assert.notOk(query.includes('firstName'));
  });

  test('mandaat lookup adds the unit path constraint', function (assert) {
    const query = buildEntityLookupQuery(MANDAAT_TYPE, 'Gemeenteraad', {
      administrativeUnitUri: UNIT_URI,
    });

    assert.ok(
      query.includes(
        `?uri ^org:hasPost / mandaat:isTijdspecialisatieVan? / besluit:bestuurt <${UNIT_URI}> .`,
      ),
    );
    assert.notOk(query.includes(`a <${MANDAAT_TYPE}>`));
    assert.ok(query.includes('?uri org:role ?labelSubject .'));
    assert.ok(query.includes('?labelSubject ?p ?label .'));
    assert.notOk(query.includes('skos:prefLabel|rdfs:label|dct:title'));
    assert.ok(query.includes('?label bif:contains """\'gemeenteraad\'""" .'));
    assert.notOk(query.includes('LCASE(STR('));
  });

  test('mandataris lookup uses the mandaat and persoon URIs', function (assert) {
    const query = buildMandatarisLookupQuery(MANDAAT_URI, PERSOON_URI);

    assert.ok(query.includes('?uri a mandaat:Mandataris .'));
    assert.ok(query.includes(`?uri org:holds <${MANDAAT_URI}> .`));
    assert.ok(
      query.includes(`?uri mandaat:isBestuurlijkeAliasVan <${PERSOON_URI}> .`),
    );
    assert.ok(query.includes('LIMIT 10'));
  });

  test('mandataris lookup returns the matching mandataris URI', async function (assert) {
    const fetchStub = stubFetch([
      {
        results: {
          bindings: [binding('https://example.org/mandatarissen/1')],
        },
      },
    ]);
    try {
      const result = await lookupMandatarisUri(
        { mandaatUri: MANDAAT_URI, persoonUri: PERSOON_URI },
        'https://example.org/sparql',
      );

      assert.equal(result.status, 'found');
      assert.equal(result.candidate.uri, 'https://example.org/mandatarissen/1');
      assert.deepEqual(result.candidate.types, [MANDATARIS_TYPE]);
      assert.true(result.candidate.typeMatchesExpected);
      assert.equal(fetchStub.calls.length, 1);
    } finally {
      fetchStub.restore();
    }
  });

  test('mandataris lookup does nothing without both inner URIs', async function (assert) {
    const fetchStub = stubFetch([]);
    try {
      const withoutInner = await lookupEntityUri(
        { type: MANDATARIS_TYPE, entityText: 'raadslid Jos Jannssens' },
        'https://example.org/sparql',
      );
      const withoutPersoon = await lookupMandatarisUri(
        { mandaatUri: MANDAAT_URI, persoonUri: '' },
        'https://example.org/sparql',
      );

      assert.equal(withoutInner.status, 'not-found');
      assert.equal(withoutPersoon.status, 'not-found');
      assert.equal(fetchStub.calls.length, 0);
    } finally {
      fetchStub.restore();
    }
  });

  test('candidate ranking matches person given and family names in any order', function (assert) {
    const candidates = rankEntityUriCandidates(
      [
        binding('https://example.org/person/1', {
          givenName: 'Jan',
          familyName: 'Jambon',
          actualType: PERSON_TYPE,
        }),
        binding('https://example.org/person/2', {
          givenName: 'Jan',
          familyName: 'Peeters',
          actualType: PERSON_TYPE,
        }),
      ],
      PERSON_TYPE,
      'Jambon Jan',
    );

    assert.equal(candidates[0].uri, 'https://example.org/person/1');
    assert.equal(candidates[0].label, 'Jan Jambon');
    assert.true(candidates[0].typeMatchesExpected);
  });

  test('a single-token person candidate matches on family name', function (assert) {
    const candidates = rankEntityUriCandidates(
      [
        binding('https://example.org/person/1', {
          familyName: 'Gouwy',
          actualType: 'http://www.w3.org/ns/person#Persoon',
        }),
      ],
      PERSON_TYPE,
      'Gouwy',
    );

    assert.equal(candidates[0].uri, 'https://example.org/person/1');
    assert.equal(candidates[0].label, 'Gouwy');
    assert.true(candidates[0].typeMatchesExpected);
  });

  test('a person matched only by full name is found exactly', async function (assert) {
    const fetchStub = stubFetch([
      {
        results: {
          bindings: [
            binding('https://example.org/person/1', {
              fullName: 'Robin Gouwy',
              actualType: PERSON_TYPE,
            }),
          ],
        },
      },
    ]);
    try {
      const result = await lookupEntityUri(
        { type: PERSON_TYPE, entityText: 'Robin Gouwy' },
        'https://example.org/sparql',
      );

      assert.equal(result.status, 'found');
      assert.equal(result.candidate.uri, 'https://example.org/person/1');
      assert.equal(result.candidate.label, 'Robin Gouwy');
    } finally {
      fetchStub.restore();
    }
  });

  test('a single exact match is found and prefilled', async function (assert) {
    const fetchStub = stubFetch([
      {
        results: {
          bindings: [
            binding('https://example.org/organisation/1', {
              label: 'Stad Gent',
              actualType: ORGANISATION_TYPE,
            }),
          ],
        },
      },
    ]);
    try {
      const result = await lookupEntityUri(
        { type: ORGANISATION_TYPE, entityText: 'Stad Gent' },
        'https://example.org/sparql',
      );

      assert.equal(result.status, 'found');
      assert.equal(result.candidate.uri, 'https://example.org/organisation/1');
      assert.true(result.candidate.typeMatchesExpected);
      assert.equal(fetchStub.calls.length, 1);
    } finally {
      fetchStub.restore();
    }
  });

  test('multiple exact matches are returned for the user to choose', async function (assert) {
    const fetchStub = stubFetch([
      {
        results: {
          bindings: [
            binding('https://example.org/person/1', {
              givenName: 'Jan',
              familyName: 'Jambon',
              actualType: PERSON_TYPE,
            }),
            binding('https://example.org/person/2', {
              givenName: 'Jan',
              familyName: 'Jambon',
              actualType: PERSON_TYPE,
            }),
          ],
        },
      },
    ]);
    try {
      const result = await lookupEntityUri(
        {
          type: PERSON_TYPE,
          entityText: 'Jan Jambon',
          administrativeUnitUri: UNIT_URI,
        },
        'https://example.org/sparql',
      );

      assert.equal(result.status, 'multiple');
      assert.deepEqual(
        result.candidates.map(({ uri }) => uri),
        ['https://example.org/person/1', 'https://example.org/person/2'],
      );
    } finally {
      fetchStub.restore();
    }
  });

  test('flags a different non-person type without blocking the result', async function (assert) {
    const fetchStub = stubFetch([
      {
        results: {
          bindings: [
            binding('https://example.org/organisation/1', {
              label: 'Stad Gent',
              actualType: BESTUURSORGAAN_TYPE,
            }),
          ],
        },
      },
    ]);
    try {
      const result = await lookupEntityUri(
        { type: ORGANISATION_TYPE, entityText: 'Stad Gent' },
        'https://example.org/sparql',
      );

      assert.equal(result.status, 'found');
      assert.equal(result.candidate.uri, 'https://example.org/organisation/1');
      assert.false(result.candidate.typeMatchesExpected);
      assert.equal(fetchStub.calls.length, 1);
    } finally {
      fetchStub.restore();
    }
  });

  test('returns not-found when the lookup is empty', async function (assert) {
    const fetchStub = stubFetch([{ results: { bindings: [] } }]);
    try {
      const result = await lookupEntityUri(
        { type: ORGANISATION_TYPE, entityText: 'Onbekend' },
        'https://example.org/sparql',
      );

      assert.equal(result.status, 'not-found');
      assert.equal(fetchStub.calls.length, 1);
    } finally {
      fetchStub.restore();
    }
  });

  test('looks up persons without a current administrative unit', async function (assert) {
    const fetchStub = stubFetch([{ results: { bindings: [] } }]);
    try {
      const result = await lookupEntityUri(
        { type: PERSON_TYPE, entityText: 'Robin Gouwy' },
        'https://example.org/sparql',
      );

      assert.equal(result.status, 'not-found');
      assert.equal(fetchStub.calls.length, 1);
      assert.notOk(fetchStub.calls[0].body.includes('besluit%3Abestuurt'));
    } finally {
      fetchStub.restore();
    }
  });

  test('verifies that a manual URI has an rdf:type', async function (assert) {
    const fetchStub = stubFetch([
      {
        results: {
          bindings: [{ type: { value: BESTUURSORGAAN_TYPE } }],
        },
      },
    ]);
    try {
      const result = await verifyEntityUri(
        'https://example.org/organisation/1',
        ORGANISATION_TYPE,
        'https://example.org/sparql',
      );

      assert.true(result.exists);
      assert.false(result.typeMatchesExpected);
      assert.deepEqual(result.types, [BESTUURSORGAAN_TYPE]);
      assert.ok(
        fetchStub.calls[0].body.includes(
          encodeURIComponent(
            buildEntityUriVerificationQuery(
              'https://example.org/organisation/1',
            ).trim(),
          ),
        ),
      );
    } finally {
      fetchStub.restore();
    }
  });

  test('rejects a manual URI without any rdf:type', async function (assert) {
    const fetchStub = stubFetch([{ results: { bindings: [] } }]);
    try {
      const result = await verifyEntityUri(
        'https://example.org/not-an-entity',
        ORGANISATION_TYPE,
        'https://example.org/sparql',
      );

      assert.false(result.exists);
    } finally {
      fetchStub.restore();
    }
  });

  test('validates absolute http(s) URIs', function (assert) {
    assert.true(isValidEntityUri('https://example.org/entity/1'));
    assert.false(isValidEntityUri('not a uri'));
    assert.false(isValidEntityUri('/relative/path'));
    assert.false(isValidEntityUri(''));
  });
});
