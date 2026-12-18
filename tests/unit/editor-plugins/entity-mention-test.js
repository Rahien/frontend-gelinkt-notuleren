import { module, test } from 'qunit';

import {
  createEntityMentionAttrs,
  getEntityMentionDecisionUri,
  getEntityMentionEntityType,
  getEntityMentionEntityUri,
  RDF_TYPE,
  SCHEMA_MENTIONS,
} from 'frontend-gelinkt-notuleren/editor-plugins/entity-mention';

const DECISION_URI = 'https://example.org/decisions/1';
const ENTITY_URI = 'https://example.org/entities/1';
const ENTITY_TYPE = 'http://xmlns.com/foaf/0.1/Person';

module('Unit | Editor plugins | entity-mention', function () {
  test('it stores the entity as subject and the decision as a schema:mentions backlink', function (assert) {
    const attrs = createEntityMentionAttrs({
      entityUri: ENTITY_URI,
      entityType: ENTITY_TYPE,
      decisionUri: DECISION_URI,
    });
    const node = { attrs };

    assert.equal(getEntityMentionEntityUri(node), ENTITY_URI);
    assert.equal(getEntityMentionEntityType(node), ENTITY_TYPE);
    assert.equal(getEntityMentionDecisionUri(node), DECISION_URI);
    assert.equal(attrs.properties.length, 1);
    assert.equal(attrs.properties[0].predicate, RDF_TYPE);
    assert.equal(attrs.properties[0].object.value, ENTITY_TYPE);
    assert.equal(attrs.backlinks.length, 1);
    assert.equal(attrs.backlinks[0].predicate, SCHEMA_MENTIONS);
    assert.equal(attrs.backlinks[0].subject.value, DECISION_URI);
  });

  test('every occurrence gets its own RDFa node id', function (assert) {
    const first = createEntityMentionAttrs({
      entityUri: ENTITY_URI,
      entityType: ENTITY_TYPE,
      decisionUri: DECISION_URI,
    });
    const second = createEntityMentionAttrs({
      entityUri: ENTITY_URI,
      entityType: ENTITY_TYPE,
      decisionUri: DECISION_URI,
    });

    assert.notEqual(first.__rdfaId, second.__rdfaId);
  });
});
