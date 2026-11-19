import Component from '@glimmer/component';
import { action } from '@ember/object';

import { getCurrentBesluitURI } from '@lblod/ember-rdfa-editor-lblod-plugins/utils/decision-utils';
import {
  closeMandatarisModal,
  createMandatarisAttrs,
  getMandatarisModalPluginState,
  openMandatarisModal,
} from '../../../editor-plugins/mandataris-plugin';

export default class MandatarisSidebarInsertComponent extends Component {
  get controller() {
    return this.args.controller;
  }

  get modalEnabled() {
    return (
      getMandatarisModalPluginState(this.controller.mainEditorState)
        ?.modalOpen ?? false
    );
  }

  get decisionUri() {
    return getCurrentBesluitURI(this.controller);
  }

  get isDisabled() {
    return !this.decisionUri;
  }

  @action
  toggleModal() {
    if (this.modalEnabled) {
      closeMandatarisModal(this.controller.mainEditorView);
    } else {
      openMandatarisModal(this.controller.mainEditorView);
    }
  }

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
