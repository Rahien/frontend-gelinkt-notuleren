/**
 * Example plugin that allows an author to link a "mandataris" (a mandatee/local
 * representative) to the "besluit" (decision) they are currently editing.
 *
 * The plugin consists of three cooperating pieces:
 *
 *  1. An EmberNode (`mandatarisNode`) that renders the mandataris as an inline pill in
 *     the document and carries the RDFa that links it to the decision. This is the part
 *     that matters for the generated RDF: the decision URI is stored on the node itself
 *     (see `createMandatarisAttrs`), so the link does not depend on whatever node happens
 *     to wrap the mandataris at render time.
 *  2. A tiny ProseMirror plugin that only tracks whether the search/replace modal is open.
 *     The state lives in the editor instead of in a component because the modal can be
 *     opened from two different places (the sidebar button and the contextual/slash menu),
 *     while only one component renders it.
 *  3. Helper functions used by the sidebar and by the node view to create the node with
 *     the correct attributes.
 */

// `createEmberNodeSpec` turns the config below into a ProseMirror node spec, while
// `createEmberNodeView` turns the same config into a node view that renders an Ember
// component. Both are needed because the editor registers the schema part and the view
// part separately (see `app/services/editor/agendapoint.ts`).
import {
  createEmberNodeSpec,
  createEmberNodeView,
} from '@lblod/ember-rdfa-editor/utils/ember-node';
// PluginKey/ProsePlugin are used for the modal-open state that is shared between the
// sidebar and the contextual action.
import { PluginKey, ProsePlugin } from '@lblod/ember-rdfa-editor';
// These three helpers implement the "rdfa-aware" node approach:
//  - `rdfaAttrSpec` adds the `subject`/`properties`/`backlinks`/... attributes to the node;
//  - `getRdfaAttrs` reads those attributes back when the document HTML is parsed;
//  - `renderRdfaAware` writes the node back to HTML, including the hidden RDFa spans.
// Using this combination (instead of hand-written `resource`/`typeof`/`property`/`rev`
// attributes) is what keeps the RDFa valid and anchored to a known subject.
import {
  getRdfaAttrs,
  renderRdfaAware,
  rdfaAttrSpec,
} from '@lblod/ember-rdfa-editor/core/schema';
// The data factory creates the RDF terms (`namedNode`, `resourceNode`, ...) that the
// node attributes expect. Using it keeps the attribute shape identical to the one the
// editor itself produces when it parses/serialises RDFa.
import { sayDataFactory } from '@lblod/ember-rdfa-editor/core/say-data-factory';
// Shared namespaces so we use the same URIs as the rest of the application instead of
// hard-coded strings.
import {
  EXT,
  MANDAAT,
  RDF,
} from '@lblod/ember-rdfa-editor-lblod-plugins/utils/constants';
// Every resource node needs a stable id that is unique within the document. The editor
// uses it internally (e.g. by the rdfa-info plugin) to track nodes across transactions.
import { v4 as uuidv4 } from 'uuid';
// The node view (the pill the author sees and clicks).
import MandatarisViewComponent from 'frontend-gelinkt-notuleren/components/editor-plugins/mandataris/view';
// Formats the mandate period for display in the pill and in the exported HTML.
import { formatMandatarisPeriod } from 'frontend-gelinkt-notuleren/utils/mandataris-date-range';

/**
 * @typedef {import('@lblod/ember-rdfa-editor/utils/ember-node').EmberNodeConfig} EmberNodeConfig
 */

// Tells `rdfaAttrSpec`, `getRdfaAttrs` and `renderRdfaAware` to use the new RDFa
// representation (a subject + explicit properties/backlinks) rather than the legacy
// "classic" HTML attributes. It is a constant so all three helpers are guaranteed to
// agree; mixing both representations silently loses triples.
const rdfaAware = true;

// The two directions of the same relationship. Both were emitted by the original
// hand-written markup (`property="ext:mention"` plus `rev="ext:isMentionedBy"`), so both
// are written here as well to keep the generated RDF unchanged. Keeping them as named
// constants avoids a typo in one direction only and makes the intent obvious.
const MENTIONS = EXT('mention');
const MENTIONED_BY = EXT('isMentionedBy');

/**
 * Builds the human-readable text for the node.
 *
 * This is only used when the document is serialised to HTML (`toDOM` below), for example
 * when saving or when another part of the app reads `controller.htmlContent`. The live
 * pill in the editor has its own `displayName` getter in the view component; that getter
 * exists so the pill re-renders reactively when the node attributes change.
 */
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
 * This function is called in two places:
 *  - when the author inserts a mandataris from the sidebar (`sidebar-insert.js`);
 *  - when the author replaces an existing mandataris from the node view (`view.js`).
 *
 * In both cases the URI of the decision is passed in explicitly. That is the core of this
 * example: previously the markup relied on the surrounding element being the decision, so
 * moving the node (or wrapping it in something else) silently linked it to the wrong
 * resource. By storing the decision URI in the node's own RDFa attributes, the generated
 * triples stay correct no matter where the node ends up in the document.
 */
export function createMandatarisAttrs({ mandataris, decisionUri }) {
  // `properties` are the triples with the mandataris as subject. The `rdf:type` triple is
  // mandatory: it is what makes the URI recognisable as a mandataris in the published
  // data (and what other tooling uses to find mandatees in the document).
  const properties = [
    {
      predicate: RDF('type').full,
      object: sayDataFactory.namedNode(MANDAAT('Mandataris').full),
    },
  ];
  // `backlinks` are triples that point *to* the mandataris node from another subject.
  // The editor uses this mechanism to render an incoming triple (`rev="..."`) from the
  // node's own RDFa context. We use it for `<decision> ext:mention <mandataris>`, which is
  // the triple the old markup produced implicitly through `property` on the wrapping
  // element.
  const backlinks = [];
  if (decisionUri) {
    // Explicit inverse: <mandataris> ext:isMentionedBy <decision>.
    // This is the counterpart of the backlink below. It is stored as a normal property
    // because its subject is the mandataris itself, so it is rendered from this node and
    // not from the decision.
    properties.push({
      predicate: MENTIONED_BY.full,
      object: sayDataFactory.namedNode(decisionUri),
    });
    // Forward triple: <decision> ext:mention <mandataris>.
    // Rendered as `rev="ext:mention" resource="<decision>"` inside this node's hidden RDFa
    // container. Because the subject of that statement is the decision URI we just stored,
    // it no longer matters whether the actual HTML parent is a decision.
    backlinks.push({
      subject: sayDataFactory.resourceNode(decisionUri),
      predicate: MENTIONS.full,
    });
  }
  return {
    // Declare the node as an RDFa resource: it defines a subject (`subject` below) and can
    // have outgoing and incoming triples. Without this the editor would treat it as plain
    // content and the RDFa tools would not manage it.
    rdfaNodeType: 'resource',
    // The mandataris URI is the subject of the node. Together with the properties above,
    // this produces the `?mandataris a mandaat:Mandataris` and
    // `?mandataris ext:isMentionedBy ?decision` triples.
    subject: mandataris.uri,
    // A fresh id for this specific node instance. It must be unique because the editor
    // uses it to track the node and to restore selections/mappings after transactions.
    __rdfaId: uuidv4(),
    properties,
    backlinks,
    // Display data. It is stored as plain attributes (and rendered as `data-*` in the
    // HTML) because the pill must be renderable without querying the backend: the node
    // only needs to remember what the author picked. The authoritative person data still
    // lives in the triplestore under `subject`.
    firstName: mandataris.firstName,
    lastName: mandataris.lastName,
    label: mandataris.label,
    start: mandataris.start,
    end: mandataris.end,
    // Kept from the original example. It marks whether the reference may be shown in the
    // public version of the document; the current UI does not expose it yet, but the
    // attribute is preserved so that adding a toggle later does not break existing nodes.
    publicReference: true,
  };
}

/**
 * Returns the decision URI that is stored on an existing mandataris node.
 *
 * Used when replacing a mandataris: the new node must keep pointing at the same decision,
 * so we read the relationship from the old node instead of guessing it from the current
 * selection (the selection may have moved while the modal was open).
 *
 * Only the `ext:mention` backlink is considered, because that is the link this plugin
 * creates. If the node has no such backlink (for example because it was pasted in from a
 * document without the plugin), the function returns `undefined` and the replacement is
 * created without a decision link rather than with a wrong one.
 */
export function getMandatarisDecisionUri(node) {
  return node.attrs.backlinks?.find((backlink) =>
    MENTIONS.matches(backlink.predicate),
  )?.subject.value;
}

/**
 * The configuration for the EmberNode.
 *
 * @type {EmberNodeConfig}
 */
const emberNodeConfig = {
  // The name is used in the `data-ember-node` marker in the HTML. Keeping it in sync with
  // `parseDOM` below is what allows the node to survive a round-trip through HTML.
  name: 'mandataris-view',
  // The component that renders the pill in the editor.
  component: MandatarisViewComponent,
  // Inline: the mandataris is mentioned in running text, not as a separate block.
  inline: true,
  // Put it in the same group as the other inline variables so it can be inserted
  // anywhere those can be inserted.
  group: 'inline variable',
  // Atomic: the pill behaves as a single unit for selection and arrow keys, which is what
  // an author expects from a reference.
  atom: true,
  // Dragging is disabled: the node carries RDFa that must stay in its decision context,
  // and the original example deliberately only supported insert/replace/delete.
  draggable: false,
  attrs: {
    // Adds the rdfa-aware attributes (`subject`, `properties`, `backlinks`,
    // `rdfaNodeType`, ...). They are required for both `renderRdfaAware` and
    // `getRdfaAttrs` to work.
    ...rdfaAttrSpec({ rdfaAware }),
    // The display attributes. Defaults make a freshly created node valid even if a caller
    // forgets one of them (for example when replacing a malformed node).
    firstName: { default: '' },
    lastName: { default: '' },
    label: { default: '' },
    start: { default: '' },
    end: { default: '' },
    publicReference: { default: true },
  },
  /**
   * Serialises the node to HTML.
   *
   * `renderRdfaAware` does the heavy lifting: it renders the visible `<span>` with the
   * `about="<mandataris-uri>"` attribute and adds a hidden container with spans for the
   * `rdf:type`, `ext:isMentionedBy` and `ext:mention` triples. This is also the HTML that
   * is saved and later parsed again, so the `data-mv-*` attributes are added to make the
   * display values survive that round-trip.
   *
   * The `state` argument is forwarded because `renderRdfaAware` uses it to resolve
   * pointer chains; the editor passes it when this function is invoked by the serializer.
   */
  toDOM: (node, state) => {
    return renderRdfaAware(
      {
        renderable: node,
        tag: 'span',
        attrs: {
          // Marker used by `parseDOM` below and by the search modal to detect which
          // mandatarissen are already in the document.
          'data-ember-node': 'mandataris-view',
          // Display data, mirrored into attributes so it can be restored when the saved
          // HTML is loaded again.
          'data-mv-public-reference': node.attrs.publicReference,
          'data-mv-first-name': node.attrs.firstName,
          'data-mv-last-name': node.attrs.lastName,
          'data-mv-label': node.attrs.label,
          'data-mv-start': node.attrs.start,
          'data-mv-end': node.attrs.end,
        },
        // The visible text of the reference.
        content: getDisplayName(node),
      },
      state,
    );
  },
  parseDOM: [
    {
      tag: 'span',
      /**
       * Rebuilds the node attributes from the saved HTML.
       *
       * The checks are deliberately strict:
       *  - only spans this plugin created are considered (`data-ember-node`);
       *  - the span must contain rdfa-aware resource attributes, otherwise we would claim
       *    an unrelated span (and end up with a node that has no subject).
       */
      getAttrs(element) {
        if (element.dataset['emberNode'] !== 'mandataris-view') {
          return false;
        }
        const attrs = getRdfaAttrs(element, { rdfaAware });
        if (!attrs || attrs.rdfaNodeType !== 'resource') {
          return false;
        }
        return {
          // Spread first: the RDFa attributes (`subject`, `properties`, `backlinks`, ...)
          // are the source of truth for the link and must win over anything below.
          ...attrs,
          // Restore the display data from the `data-mv-*` attributes.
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

// The schema part: registers the node type (and its `mandatarisNode` name) with the
// editor schema.
export const mandatarisNode = createEmberNodeSpec(emberNodeConfig);
// The view part: tells the editor to render this node with the Ember component.
export const mandatarisNodeView = createEmberNodeView(emberNodeConfig);

// Currently unused. Kept as the descriptor for the generic widget-registry integration:
// if this plugin is ever registered as a widget, `componentName` points at the sidebar
// entry. The sidebar is currently mounted explicitly instead (see
// `agendapoint-edit.gts`), because that gives control over its position in the insert menu.
export const mandatarisWidget = {
  desiredLocation: 'insertSidebar',
  componentName: 'editor-plugins/mandataris/sidebar-insert',
};

// Key for the modal-open state. A dedicated key (instead of a plain string used ad hoc)
// guarantees that only this plugin reads/writes the state, and makes the state
// discoverable/debuggable in ProseMirror devtools.
export const mandatarisModalPluginKey = new PluginKey(
  'MANDATARIS_MODAL_PLUGIN',
);

/**
 * Opens the modal.
 *
 * Implemented as a metadata-only transaction: nothing in the document changes, but the
 * plugin (and therefore every component subscribed to the editor state) is notified. This
 * is what allows the sidebar button and the contextual action to open the same modal even
 * though they live in different parts of the UI.
 */
export function openMandatarisModal(view) {
  const tr = view.state.tr;
  tr.setMeta(mandatarisModalPluginKey, { action: 'open_mandataris_modal' });
  view.dispatch(tr);
}

/**
 * Closes the modal. Same mechanism as `openMandatarisModal`; kept as a separate function
 * so callers do not have to know the action names.
 */
export function closeMandatarisModal(view) {
  const tr = view.state.tr;
  tr.setMeta(mandatarisModalPluginKey, { action: 'close_mandataris_modal' });
  view.dispatch(tr);
}

/**
 * The same "open" action, wrapped as a ProseMirror command.
 *
 * The contextual action / slash command API expects a command, not a function that
 * dispatches directly. Returning `false` when there is no dispatch function is the
 * command-API convention for "this command cannot run right now"; the editor uses that to
 * decide whether to offer the action.
 */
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

/**
 * The plugin that keeps track of whether the modal is open.
 *
 * Keeping this in editor state (instead of a tracked property on the sidebar component)
 * has two advantages:
 *  - the contextual action can open the modal even when the sidebar is not the thing that
 *    triggered it;
 *  - the state survives component re-renders and is automatically reset when the editor
 *    state is recreated.
 */
export function mandatarisModalPlugin() {
  return new ProsePlugin({
    key: mandatarisModalPluginKey,
    state: {
      // The modal always starts closed.
      init() {
        return { modalOpen: false };
      },
      // Only react to our own metadata. All other transactions return the previous state
      // unchanged, so ordinary typing does not cause unnecessary re-renders.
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

/**
 * Small accessor so components do not have to deal with the plugin key directly (and so
 * they get `undefined` instead of throwing when the plugin is not registered, e.g. in a
 * headless editor).
 */
export function getMandatarisModalPluginState(state) {
  return mandatarisModalPluginKey.getState(state);
}
