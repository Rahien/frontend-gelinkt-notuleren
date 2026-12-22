import { module, test } from 'qunit';
import { EditorState, Schema } from '@lblod/ember-rdfa-editor';
import {
  entityDiscoveryPlugin,
  entityDiscoveryPluginKey,
  getEntitySuggestions,
} from 'frontend-gelinkt-notuleren/editor-plugins/entity-discovery-plugin';
import { RDF_TYPE } from 'frontend-gelinkt-notuleren/editor-plugins/entity-mention';

const PERSON_TYPE = 'http://xmlns.com/foaf/0.1/Person';
const ORGANISATION_TYPE = 'http://www.w3.org/ns/org#Organization';
const MANDAAT_TYPE = 'http://data.vlaanderen.be/ns/mandaat#Mandaat';
const MANDATARIS_TYPE = 'http://data.vlaanderen.be/ns/mandaat#Mandataris';

const schema = new Schema({
  nodes: {
    doc: { content: 'block+' },
    paragraph: { group: 'block', content: 'inline*' },
    text: { group: 'inline' },
    entityMention: {
      group: 'inline',
      inline: true,
      content: 'inline+',
      attrs: {
        subject: { default: null },
        properties: { default: [] },
      },
    },
  },
});

function suggestion(
  uri,
  start = 0,
  end = 11,
  type = PERSON_TYPE,
  entityText = 'Robin Gouwy',
) {
  return { uri, start, end, type, entityText };
}

function mention(uri, content, type = PERSON_TYPE) {
  return schema.nodes.entityMention.create(
    {
      subject: uri,
      properties: type
        ? [
            {
              predicate: RDF_TYPE,
              object: { value: type },
            },
          ]
        : [],
    },
    typeof content === 'string' ? schema.text(content) : content,
  );
}

function docWithContent(content) {
  return schema.nodes.doc.create(
    null,
    schema.nodes.paragraph.create(null, content),
  );
}

module('Unit | Editor plugins | entity-discovery-plugin', function () {
  test('filters accepted suggestions by type, mention text, and range', function (assert) {
    const doc = docWithContent([
      mention('https://example.org/entities/a', 'Robin Gouwy'),
    ]);
    const sameEntity = suggestion('https://example.org/proposed/a');
    const laterOccurrence = suggestion(
      'https://example.org/proposed/a',
      12,
      23,
    );
    const withoutUri = {
      start: 0,
      end: 11,
      type: PERSON_TYPE,
      entityText: 'Robin Gouwy',
    };
    const differentType = {
      uri: 'https://example.org/proposed/b',
      start: 0,
      end: 11,
      type: ORGANISATION_TYPE,
      entityText: 'Robin Gouwy',
    };

    const state = EditorState.create({
      doc,
      schema,
      plugins: [entityDiscoveryPlugin({})],
    });
    const nextState = state.apply(
      state.tr.setMeta(entityDiscoveryPluginKey, {
        suggestions: [sameEntity, laterOccurrence, withoutUri, differentType],
      }),
    );

    assert.deepEqual(getEntitySuggestions(nextState), [
      laterOccurrence,
      differentType,
    ]);
  });

  test('filters suggestions for nested accepted mentions', function (assert) {
    const mandaat = mention(
      'https://example.org/entities/mandaat',
      'raadslid',
      MANDAAT_TYPE,
    );
    const persoon = mention(
      'https://example.org/entities/persoon',
      'Robin Gouwy',
      PERSON_TYPE,
    );
    const mandataris = mention(
      'https://example.org/entities/mandataris',
      [mandaat, schema.text(' '), persoon],
      MANDATARIS_TYPE,
    );
    const doc = docWithContent([
      schema.text('Gehoord van '),
      mandataris,
      schema.text('.'),
    ]);
    const suggestions = [
      suggestion(
        'https://example.org/proposed/mandataris',
        12,
        32,
        MANDATARIS_TYPE,
        'raadslid Robin Gouwy',
      ),
      suggestion(
        'https://example.org/proposed/mandaat',
        12,
        20,
        MANDAAT_TYPE,
        'raadslid',
      ),
      suggestion(
        'https://example.org/proposed/persoon',
        21,
        32,
        PERSON_TYPE,
        'Robin Gouwy',
      ),
    ];
    const state = EditorState.create({
      doc,
      schema,
      plugins: [entityDiscoveryPlugin({})],
    });
    const nextState = state.apply(
      state.tr.setMeta(entityDiscoveryPluginKey, { suggestions }),
    );

    assert.deepEqual(getEntitySuggestions(nextState), []);
  });

  test('filters suggestions for legacy mentions without an entity type', function (assert) {
    const doc = docWithContent([
      mention('https://example.org/entities/a', 'Robin Gouwy', null),
    ]);
    const acceptedSuggestion = suggestion('https://example.org/proposed/a');
    const state = EditorState.create({
      doc,
      schema,
      plugins: [entityDiscoveryPlugin({})],
    });
    const nextState = state.apply(
      state.tr.setMeta(entityDiscoveryPluginKey, {
        suggestions: [acceptedSuggestion],
      }),
    );

    assert.deepEqual(getEntitySuggestions(nextState), []);
  });
});
