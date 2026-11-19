import {
  createEmberNodeSpec,
  createEmberNodeView,
} from '@lblod/ember-rdfa-editor/utils/ember-node';
import { PluginKey, ProsePlugin } from '@lblod/ember-rdfa-editor';
import {
  getRdfaAttrs,
  renderRdfaAware,
  rdfaAttrSpec,
} from '@lblod/ember-rdfa-editor/core/schema';
import { sayDataFactory } from '@lblod/ember-rdfa-editor/core/say-data-factory';
import {
  EXT,
  MANDAAT,
  RDF,
} from '@lblod/ember-rdfa-editor-lblod-plugins/utils/constants';
import { v4 as uuidv4 } from 'uuid';
import MandatarisViewComponent from 'frontend-gelinkt-notuleren/components/editor-plugins/mandataris/view';
import { formatMandatarisPeriod } from 'frontend-gelinkt-notuleren/utils/mandataris-date-range';

/**
 * @typedef {import('@lblod/ember-rdfa-editor/utils/ember-node').EmberNodeConfig} EmberNodeConfig
 */

const rdfaAware = true;

const MENTIONS = EXT('mention');
const MENTIONED_BY = EXT('isMentionedBy');

function getDisplayName(node) {
  const name = [node.attrs.firstName, node.attrs.lastName]
    .filter(Boolean)
    .join(' ');
  const displayName =
    name && node.attrs.label
      ? `${name} (${node.attrs.label})`
      : name || node.attrs.label;
  return [displayName, formatMandatarisPeriod(node.attrs.start, node.attrs.end)]
    .filter(Boolean)
    .join(' - ');
}

/**
 * Builds the attributes for a mandataris node.
 *
 * The URI of the decision is passed in and stored in the RDFa attributes of the node itself,
 * so the RDFa linking the mandataris to the decision no longer depends on the node that happens
 * to wrap the mandataris being the decision.
 */
export function createMandatarisAttrs({ mandataris, decisionUri }) {
  const properties = [
    {
      predicate: RDF('type').full,
      object: sayDataFactory.namedNode(MANDAAT('Mandataris').full),
    },
  ];
  const backlinks = [];
  if (decisionUri) {
    // <mandataris> ext:isMentionedBy <decision>
    properties.push({
      predicate: MENTIONED_BY.full,
      object: sayDataFactory.namedNode(decisionUri),
    });
    // <decision> ext:mention <mandataris>
    backlinks.push({
      subject: sayDataFactory.resourceNode(decisionUri),
      predicate: MENTIONS.full,
    });
  }
  return {
    rdfaNodeType: 'resource',
    subject: mandataris.uri,
    __rdfaId: uuidv4(),
    properties,
    backlinks,
    firstName: mandataris.firstName,
    lastName: mandataris.lastName,
    label: mandataris.label,
    start: mandataris.start,
    end: mandataris.end,
    publicReference: true,
  };
}

export function getMandatarisDecisionUri(node) {
  return node.attrs.backlinks?.find((backlink) =>
    MENTIONS.matches(backlink.predicate),
  )?.subject.value;
}

/**
 * @type {EmberNodeConfig}
 */
const emberNodeConfig = {
  name: 'mandataris-view',
  component: MandatarisViewComponent,
  inline: true,
  group: 'inline variable',
  atom: true,
  draggable: false,
  attrs: {
    ...rdfaAttrSpec({ rdfaAware }),
    firstName: { default: '' },
    lastName: { default: '' },
    label: { default: '' },
    start: { default: '' },
    end: { default: '' },
    publicReference: { default: true },
  },
  toDOM: (node, state) => {
    return renderRdfaAware(
      {
        renderable: node,
        tag: 'span',
        attrs: {
          'data-ember-node': 'mandataris-view',
          'data-mv-public-reference': node.attrs.publicReference,
          'data-mv-first-name': node.attrs.firstName,
          'data-mv-last-name': node.attrs.lastName,
          'data-mv-label': node.attrs.label,
          'data-mv-start': node.attrs.start,
          'data-mv-end': node.attrs.end,
        },
        content: getDisplayName(node),
      },
      state,
    );
  },
  parseDOM: [
    {
      tag: 'span',
      getAttrs(element) {
        if (element.dataset['emberNode'] !== 'mandataris-view') {
          return false;
        }
        const attrs = getRdfaAttrs(element, { rdfaAware });
        if (!attrs || attrs.rdfaNodeType !== 'resource') {
          return false;
        }
        return {
          ...attrs,
          firstName: element.dataset.mvFirstName,
          lastName: element.dataset.mvLastName,
          label: element.dataset.mvLabel,
          start: element.dataset.mvStart,
          end: element.dataset.mvEnd,
          publicReference: element.dataset.mvPublicReference !== 'false',
        };
      },
    },
  ],
};

export const mandatarisNode = createEmberNodeSpec(emberNodeConfig);
export const mandatarisNodeView = createEmberNodeView(emberNodeConfig);

// unused
export const mandatarisWidget = {
  desiredLocation: 'insertSidebar',
  componentName: 'editor-plugins/mandataris/sidebar-insert',
};

export const mandatarisModalPluginKey = new PluginKey(
  'MANDATARIS_MODAL_PLUGIN',
);

export function openMandatarisModal(view) {
  const tr = view.state.tr;
  tr.setMeta(mandatarisModalPluginKey, { action: 'open_mandataris_modal' });
  view.dispatch(tr);
}

export function closeMandatarisModal(view) {
  const tr = view.state.tr;
  tr.setMeta(mandatarisModalPluginKey, { action: 'close_mandataris_modal' });
  view.dispatch(tr);
}

export function openMandatarisModalCommand() {
  return function (state, dispatch) {
    if (!dispatch) {
      return false;
    }
    const tr = state.tr;
    tr.setMeta(mandatarisModalPluginKey, { action: 'open_mandataris_modal' });
    dispatch(tr);
    return true;
  };
}

export function mandatarisModalPlugin() {
  return new ProsePlugin({
    key: mandatarisModalPluginKey,
    state: {
      init() {
        return { modalOpen: false };
      },
      apply(tr, pluginState) {
        const meta = tr.getMeta(mandatarisModalPluginKey);
        if (!meta || typeof meta !== 'object' || !('action' in meta)) {
          return pluginState;
        }

        if (meta.action === 'open_mandataris_modal') {
          return { modalOpen: true };
        }
        if (meta.action === 'close_mandataris_modal') {
          return { modalOpen: false };
        }
        return pluginState;
      },
    },
  });
}

export function getMandatarisModalPluginState(state) {
  return mandatarisModalPluginKey.getState(state);
}
