import Component from '@glimmer/component';
import { service } from '@ember/service';
import { on } from '@ember/modifier';
import t from 'ember-intl/helpers/t';
import type IntlService from 'ember-intl/services/intl';
import AuModal from '@appuniversum/ember-appuniversum/components/au-modal';
import AuButton from '@appuniversum/ember-appuniversum/components/au-button';
import { CheckIcon } from '@appuniversum/ember-appuniversum/components/icons/check';
import { CrossIcon } from '@appuniversum/ember-appuniversum/components/icons/cross';
import type { EntitySuggestion } from 'frontend-gelinkt-notuleren/editor-plugins/entity-discovery-plugin';
import { getEntityTypeLabel } from 'frontend-gelinkt-notuleren/utils/entity-types';
import { action } from '@ember/object';

type Sig = {
  Args: {
    suggestion: EntitySuggestion;
    turtle?: string;
    onClose: () => void;
  };
};

export default class EntitySuggestionModal extends Component<Sig> {
  @service declare intl: IntlService;

  get typeLabel(): string {
    return getEntityTypeLabel(
      this.args.suggestion.type,
      this.args.suggestion.typeLabel,
      this.intl,
    );
  }

  @action
  accept() {
    console.log(
      'Entity suggestion accepted:',
      this.args.suggestion,
      this.args.turtle,
    );
    this.args.onClose();
  }

  @action
  reject() {
    console.log('Entity suggestion rejected:', this.args.suggestion);
    this.args.onClose();
  }

  <template>
    <AuModal
      @title={{t 'entity-discovery.suggested-entity'}}
      @modalOpen={{true}}
      @closeModal={{@onClose}}
      as |Modal|
    >
      <Modal.Body>
        <p class='au-u-margin-bottom-small'>
          <strong>{{t 'entity-discovery.entity-type'}}:</strong>
          {{this.typeLabel}}
        </p>
        <p>
          <strong>{{t 'entity-discovery.entity-text'}}:</strong>
          {{@suggestion.entityText}}
        </p>
      </Modal.Body>
      <Modal.Footer>
        <AuButton @icon={{CheckIcon}} {{on 'click' this.accept}}>
          {{t 'entity-discovery.accept'}}
        </AuButton>
        <AuButton
          @skin='secondary'
          @icon={{CrossIcon}}
          {{on 'click' this.reject}}
        >
          {{t 'entity-discovery.reject'}}
        </AuButton>
      </Modal.Footer>
    </AuModal>
  </template>
}
