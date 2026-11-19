import Component from '@glimmer/component';
import { action } from '@ember/object';

// `getCurrentBesluitURI` is the shared helper the other plugins use to answer "which
// decision is the cursor in?". It handles both cases (cursor inside the decision and the
// decision node itself being selected) and returns the decision's RDFa subject. Using the
// shared helper instead of a local `findAncestors` keeps the definition of "inside a
// decision" identical across the application.
import { getCurrentBesluitURI } from '@lblod/ember-rdfa-editor-lblod-plugins/utils/decision-utils';
// `createMandatarisAttrs` builds the node attributes, including the RDFa that links the
// mandataris to the decision. `closeMandatarisModal`/`openMandatarisModal`/... are the
// plugin's shared modal state. Importing them here (instead of duplicating state in this
// component) is what lets the contextual action open the same modal.
import {
  closeMandatarisModal,
  createMandatarisAttrs,
  getMandatarisModalPluginState,
  openMandatarisModal,
} from '../../../editor-plugins/mandataris-plugin';

/**
 * Sidebar entry point for inserting a mandataris.
 *
 * This component is deliberately thin: it only provides the button, the decision lookup
 * and the insertion transaction. Everything about the node and its RDFa lives in the
 * plugin (`app/editor-plugins/mandataris-plugin`), so the same logic is reused when a
 * mandataris is replaced from the node view.
 */
export default class MandatarisSidebarInsertComponent extends Component {
  // The editor controller is passed in by the sidebar (see `agendapoint-edit.gts`).
  // Exposed as a getter so the template and the actions read the same object.
  get controller() {
    return this.args.controller;
  }

  // Whether the modal is open is stored in the editor's plugin state, not in this
  // component. The contextual action can therefore open the modal without this component
  // having to expose a public method, and the state stays consistent when the editor
  // re-renders.
  get modalEnabled() {
    return (
      getMandatarisModalPluginState(this.controller.mainEditorState)
        ?.modalOpen ?? false
    );
  }

  // The decision that a newly inserted mandataris should be linked to.
  //
  // Resolved from the current editor selection at the moment of insertion. This is the
  // URI that is passed into `createMandatarisAttrs` and stored on the node, so the
  // generated RDFa does not depend on the element that wraps the mandataris later on.
  get decisionUri() {
    return getCurrentBesluitURI(this.controller);
  }

  // Without a decision there is nothing to link the mandataris to, so the button is
  // disabled outside a decision. This also prevents inserting a node whose link would be
  // empty, which would be hard to repair afterwards.
  get isDisabled() {
    return !this.decisionUri;
  }

  // Toggles the shared modal state. Using the plugin's open/close helpers (which dispatch
  // a metadata-only transaction) means the node view and the contextual action all see
  // the same "open" state.
  @action
  toggleModal() {
    if (this.modalEnabled) {
      closeMandatarisModal(this.controller.mainEditorView);
    } else {
      openMandatarisModal(this.controller.mainEditorView);
    }
  }

  /**
   * Inserts the selected mandataris at the cursor.
   *
   * Steps, and why they are in this order:
   *  1. close the modal first, so the UI is gone before the document changes and cannot
   *     react to a transaction that is still in progress;
   *  2. resolve the decision URI while the selection is still the one the author had when
   *     they opened the modal (the decision URI is the whole point of this plugin);
   *  3. create the node with `createMandatarisAttrs`, which puts the decision URI in the
   *     node's RDFa attributes;
   *  4. use `replaceSelectionWith` so the node lands exactly where the author's cursor is,
   *     which is the position the editor's undo history expects.
   */
  @action
  insertMandataris(mandataris) {
    closeMandatarisModal(this.controller.mainEditorView);
    const decisionUri = this.decisionUri;
    if (!decisionUri) return;

    const { schema } = this.controller;
    this.controller.withTransaction(
      (tr) =>
        tr.replaceSelectionWith(
          schema.node(
            'mandatarisNode',
            createMandatarisAttrs({ mandataris, decisionUri }),
          ),
        ),
      { view: this.controller.mainEditorView },
    );
  }
}
