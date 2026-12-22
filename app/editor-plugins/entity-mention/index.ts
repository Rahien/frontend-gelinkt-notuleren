import {
  createEmberNodeSpec,
  createEmberNodeView,
  type EmberNodeConfig,
} from '@lblod/ember-rdfa-editor/utils/ember-node';
import {
  getRdfaAttrs,
  renderRdfaAware,
  rdfaAttrSpec,
} from '@lblod/ember-rdfa-editor/core/schema';
import { sayDataFactory } from '@lblod/ember-rdfa-editor/core/say-data-factory';
import { v4 as uuidv4 } from 'uuid';
import EntityMentionViewComponent from 'frontend-gelinkt-notuleren/components/editor-plugins/entity-mention/view';

export const SCHEMA_MENTIONS = 'http://schema.org/mentions';
export const RDF_TYPE = 'http://www.w3.org/1999/02/22-rdf-syntax-ns#type';

const rdfaAware = true;

export interface EntityMentionAttrsOptions {
  entityUri: string;
  entityType: string;
  decisionUri: string;
}

/**
 * Builds the RDFa attributes for an accepted entity mention.
 *
 * The entity URI is the subject of the node and its type is stored as an
 * `rdf:type` property. The decision link is stored as a backlink, which
 * serializes to `<decision> schema:mentions <entity>` even though the decision
 * URI is not necessarily the surrounding document node.
 *
 * Every accepted occurrence gets its own node. Duplicate triples are therefore
 * expected and intentionally not deduplicated: removing one occurrence must
 * leave the other occurrences intact.
 */
export function createEntityMentionAttrs({
  entityUri,
  entityType,
  decisionUri,
}: EntityMentionAttrsOptions) {
  return {
    rdfaNodeType: 'resource',
    subject: entityUri,
    __rdfaId: uuidv4(),
    properties: [
      {
        predicate: RDF_TYPE,
        object: sayDataFactory.namedNode(entityType),
      },
    ],
    backlinks: [
      {
        subject: sayDataFactory.resourceNode(decisionUri),
        predicate: SCHEMA_MENTIONS,
      },
    ],
  };
}

function termValue(value: unknown): string | undefined {
  if (typeof value === 'string') {
    return value;
  }
  if (value && typeof value === 'object' && 'value' in value) {
    const term = value as { value?: unknown };
    return typeof term.value === 'string' ? term.value : undefined;
  }
  return undefined;
}

export function getEntityMentionEntityUri(node: {
  attrs: Record<string, unknown>;
}): string | undefined {
  return termValue(node.attrs.subject);
}

export function getEntityMentionEntityType(node: {
  attrs: Record<string, unknown>;
}): string | undefined {
  const properties = node.attrs.properties as
    | { predicate?: unknown; object?: unknown }[]
    | undefined;
  const property = properties?.find(({ predicate }) => predicate === RDF_TYPE);
  return property ? termValue(property.object) : undefined;
}

export function getEntityMentionDecisionUri(node: {
  attrs: Record<string, unknown>;
}): string | undefined {
  const backlinks = node.attrs.backlinks as
    | { predicate?: unknown; subject?: unknown }[]
    | undefined;
  const backlink = backlinks?.find(
    ({ predicate }) => predicate === SCHEMA_MENTIONS,
  );
  return backlink ? termValue(backlink.subject) : undefined;
}

const emberNodeConfig: EmberNodeConfig = {
  name: 'entity-mention',
  component:
    EntityMentionViewComponent as unknown as EmberNodeConfig['component'],
  inline: true,
  group: 'inline',
  atom: false,
  content: 'inline+',
  draggable: false,
  domClassNames: ['say-entity-mention-node'],
  contentDomClassNames: ['say-entity-mention__editable'],
  attrs: {
    ...rdfaAttrSpec({ rdfaAware }),
  },
  toDOM(node, state) {
    return renderRdfaAware(
      {
        renderable: node,
        tag: 'span',
        attrs: {
          'data-ember-node': 'entity-mention',
          class: 'say-entity-mention',
        },
        content: 0,
      },
      state,
    );
  },
  parseDOM: [
    {
      tag: 'span',
      getAttrs(element: HTMLElement) {
        if (element.dataset['emberNode'] !== 'entity-mention') {
          return false;
        }
        const attrs = getRdfaAttrs(element, { rdfaAware });
        if (!attrs || attrs.rdfaNodeType !== 'resource') {
          return false;
        }
        return attrs;
      },
      contentElement(element: HTMLElement) {
        return (
          element.querySelector<HTMLElement>('[data-content-container]') ??
          element
        );
      },
    },
  ],
};

export const entityMentionNode = createEmberNodeSpec(emberNodeConfig);
export const entityMentionNodeView = createEmberNodeView(emberNodeConfig);
