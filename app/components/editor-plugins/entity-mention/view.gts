import Component from '@glimmer/component';
import { tracked } from '@glimmer/tracking';
import { service } from '@ember/service';
import type IntlService from 'ember-intl/services/intl';
import { action } from '@ember/object';
import { on } from '@ember/modifier';
import t from 'ember-intl/helpers/t';
import { not } from 'ember-truth-helpers';
import AuModal from '@appuniversum/ember-appuniversum/components/au-modal';
import AuButton from '@appuniversum/ember-appuniversum/components/au-button';
import AuIcon from '@appuniversum/ember-appuniversum/components/au-icon';
import { LinkIcon } from '@appuniversum/ember-appuniversum/components/icons/link';
import type { EmberNodeArgs } from '@lblod/ember-rdfa-editor/utils/ember-node';
import {
  getEntityMentionEntityType,
  getEntityMentionEntityUri,
} from 'frontend-gelinkt-notuleren/editor-plugins/entity-mention';
import { getEntityTypeLabel } from 'frontend-gelinkt-notuleren/utils/entity-types';

export default class EntityMentionView extends Component<{
  Args: EmberNodeArgs;
  Blocks: { default: [] };
}> {
  @service declare intl: IntlService;
  @tracked modalOpen = false;
  @tracked uriDraft = '';

  get canSaveUri(): boolean {
    const uri = this.uriDraft.trim();
    return uri.length > 0 && !/\s/.test(uri);
  }

  get entityTypeLabel(): string {
    const type = getEntityMentionEntityType(this.args.node);
    return type ? getEntityTypeLabel(type, undefined, this.intl) : '';
  }

  @action
  openModal(event: MouseEvent) {
    event.preventDefault();
    event.stopPropagation();
    this.uriDraft = getEntityMentionEntityUri(this.args.node) ?? '';
    this.modalOpen = true;
  }

  @action
  closeModal() {
    this.modalOpen = false;
  }

  @action
  updateUriDraft(event: Event) {
    this.uriDraft = (event.target as HTMLInputElement).value;
  }

  @action
  saveUri() {
    if (!this.canSaveUri) {
      return;
    }
    const pos = this.args.getPos();
    if (pos === undefined) {
      return;
    }
    const uri = this.uriDraft.trim();
    this.args.controller.withTransaction(
      (tr) => tr.setNodeAttribute(pos, 'subject', uri),
      { view: this.args.controller.mainEditorView },
    );
    this.closeModal();
  }

  @action
  remove() {
    const pos = this.args.getPos();
    if (pos === undefined) {
      return;
    }
    const { node, controller } = this.args;
    this.closeModal();
    controller.withTransaction(
      (tr) => tr.replaceWith(pos, pos + node.nodeSize, node.content),
      { view: controller.mainEditorView },
    );
  }

  <template>
    <span class='say-entity-mention'>
      {{yield}}
      <button
        type='button'
        class='say-entity-mention__trigger'
        contenteditable='false'
        aria-label={{t 'entity-discovery.mention-actions'}}
        title={{t 'entity-discovery.mention-actions'}}
        {{on 'click' this.openModal}}
      >
        <AuIcon @icon={{LinkIcon}} />
      </button>
      {{#if this.modalOpen}}
        <AuModal
          @title={{t 'entity-discovery.mention-modal-title'}}
          @modalOpen={{true}}
          @closeModal={{this.closeModal}}
          as |Modal|
        >
          <Modal.Body>
            {{#if this.entityTypeLabel}}
              <p class='au-u-margin-bottom-small'>
                <strong>{{t 'entity-discovery.entity-type'}}:</strong>
                {{this.entityTypeLabel}}
              </p>
            {{/if}}
            <label class='say-entity-mention__uri-label'>
              {{t 'entity-discovery.entity-uri'}}
              <input
                type='text'
                class='say-entity-mention__uri-input'
                value={{this.uriDraft}}
                {{on 'input' this.updateUriDraft}}
              />
            </label>
          </Modal.Body>
          <Modal.Footer>
            <AuButton
              @disabled={{not this.canSaveUri}}
              {{on 'click' this.saveUri}}
            >
              {{t 'entity-discovery.save'}}
            </AuButton>
            <AuButton @alert={{true}} {{on 'click' this.remove}}>
              {{t 'entity-discovery.remove'}}
            </AuButton>
            <AuButton @skin='secondary' {{on 'click' this.closeModal}}>
              {{t 'entity-discovery.close'}}
            </AuButton>
          </Modal.Footer>
        </AuModal>
      {{/if}}
    </span>
  </template>
}
