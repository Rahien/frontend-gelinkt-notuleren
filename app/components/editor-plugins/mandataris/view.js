import Component from '@glimmer/component';
import { tracked } from '@glimmer/tracking';
import { action } from '@ember/object';
// Formats the mandate start/end dates for the pill. The node stores the raw SPARQL
// values, so the formatting is done at render time and can be changed without migrating
// existing documents.
import { formatMandatarisPeriod } from 'frontend-gelinkt-notuleren/utils/mandataris-date-range';
// Shared node-attribute builder and the helper that reads the decision URI back from an
// existing node. Reusing these keeps the replacement logic identical to the insertion
// logic (in particular: the decision link is stored on the node in exactly one way).
import {
  createMandatarisAttrs,
  getMandatarisDecisionUri,
} from '../../../editor-plugins/mandataris-plugin';

/**
 * Node view for a mandataris reference.
 *
 * This is the component the author actually sees and clicks. It only renders and edits
 * the node; the RDFa and the decision link are handled by the node attributes created in
 * `createMandatarisAttrs`.
 */
export default class MandatarisViewComponent extends Component {
  // Local UI state: whether the replace modal for this specific node is open. This is
  // intentionally separate from the editor-wide modal plugin state (which is used by the
  // sidebar): several mandataris pills may exist in the document, and opening one should
  // not open the others.
  @tracked modalOpen = false;

  // Supplied by the editor's node view wrapper.
  get controller() {
    return this.args.controller;
  }

  // The ProseMirror node this view renders. It is updated by the editor when the
  // document changes, so reading `this.node.attrs` is always the current state.
  get node() {
    return this.args.node;
  }

  // The following getters derive the pill text from the node attributes only. That is
  // deliberate: the node has to be renderable even when no backend/SPARQL endpoint is
  // reachable, and the pill must not change while the author types elsewhere. The data is
  // a snapshot of what was chosen in the search modal.
  get name() {
    return [this.node.attrs.firstName, this.node.attrs.lastName]
      .filter(Boolean)
      .join(' ');
  }

  get label() {
    return this.node.attrs.label;
  }

  get period() {
    return formatMandatarisPeriod(this.node.attrs.start, this.node.attrs.end);
  }

  get displayName() {
    const name =
      this.name && this.label
        ? `${this.name} (${this.label})`
        : this.name || this.label;
    return [name, this.period].filter(Boolean).join(' - ');
  }

  // Opening the modal first selects the node in the editor.
  //
  // That selection is important: it makes the editor "own" the node, so the replace and
  // delete actions operate on a well-defined position and the user can see which
  // reference is being edited. It also matches the behaviour of the other inline
  // variables in this editor.
  @action
  openModal() {
    this.args.selectNode();
    this.modalOpen = true;
  }

  // Closing only clears the local UI state; the document is untouched.
  @action
  closeModal() {
    this.modalOpen = false;
  }

  /**
   * Replaces this reference with the mandataris selected in the modal.
   *
   * The old node is replaced (instead of edited in place) so all attributes are rebuilt
   * from a single code path. `getMandatarisDecisionUri(this.node)` is passed along to keep
   * the link to the decision: without it, replacing a reference would silently drop the
   * relationship that this plugin exists to create.
   */
  @action
  replaceMandataris(mandataris) {
    // `getPos` is supplied by ProseMirror and can return `undefined` when the node is no
    // longer part of the document (for example during teardown). Doing nothing is safer
    // than operating on a stale position.
    const pos = this.args.getPos();
    if (pos === undefined) return;

    const { schema } = this.controller;
    // Close the modal before touching the document, so the modal cannot observe or react
    // to an intermediate editor state.
    this.modalOpen = false;
    this.controller.withTransaction(
      (tr) =>
        tr.replaceWith(
          pos,
          pos + this.node.nodeSize,
          schema.node(
            'mandatarisNode',
            createMandatarisAttrs({
              mandataris,
              decisionUri: getMandatarisDecisionUri(this.node),
            }),
          ),
        ),
      { view: this.controller.mainEditorView },
    );
  }

  /**
   * Removes this reference from the document.
   *
   * The modal is closed first for the same reason as in `replaceMandataris`. Deleting the
   * node also removes the RDFa triples it carried, because the triples are derived from
   * the node's attributes.
   */
  @action
  deleteMandataris() {
    const pos = this.args.getPos();
    if (pos === undefined) return;

    this.modalOpen = false;
    this.controller.withTransaction(
      (tr) => tr.delete(pos, pos + this.node.nodeSize),
      { view: this.controller.mainEditorView },
    );
  }
}
