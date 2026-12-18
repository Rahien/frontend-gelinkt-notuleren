import Component from '@glimmer/component';
import { service } from '@ember/service';
import { on } from '@ember/modifier';
import { modifier } from 'ember-modifier';
import t from 'ember-intl/helpers/t';
import type IntlService from 'ember-intl/services/intl';
import AuModal from '@appuniversum/ember-appuniversum/components/au-modal';
import AuButton from '@appuniversum/ember-appuniversum/components/au-button';
import { CheckIcon } from '@appuniversum/ember-appuniversum/components/icons/check';
import { CrossIcon } from '@appuniversum/ember-appuniversum/components/icons/cross';
import type {
  EntityUnit,
  EntityUnitMemberRole,
} from 'frontend-gelinkt-notuleren/editor-plugins/entity-discovery-plugin';
import {
  getEntityTypeColor,
  getEntityTypeLabel,
  type EntityTypeColor,
} from 'frontend-gelinkt-notuleren/utils/entity-types';
import { action } from '@ember/object';
import { tracked } from '@glimmer/tracking';
import { not } from 'ember-truth-helpers';

type Sig = {
  Args: {
    unit: EntityUnit;
    types?: string[];
    turtle?: string;
    decisionUri?: string;
    onAccept: (unit: EntityUnit) => string | null;
    onClose: () => void;
  };
};

interface MemberEntry {
  role: EntityUnitMemberRole;
  typeLabel: string;
  entityText: string;
  color: EntityTypeColor;
}

interface RelationEntry {
  predicate: string;
  target: string;
}

function localName(uri: string): string {
  return (
    uri
      .replace(/[#/]+$/, '')
      .split(/[#/]/)
      .pop() || uri
  );
}

export default class EntitySuggestionModal extends Component<Sig> {
  @service declare intl: IntlService;
  @tracked errorMessage?: string;

  get canAccept(): boolean {
    if (!this.args.decisionUri) {
      return false;
    }
    const suggestions = [
      this.args.unit.root,
      ...this.args.unit.members.map(({ suggestion }) => suggestion),
    ];
    return suggestions.some(({ uri }) => Boolean(uri?.trim()));
  }

  get typeLabel(): string {
    return getEntityTypeLabel(
      this.args.unit.root.type,
      this.args.unit.root.typeLabel,
      this.intl,
    );
  }

  get types(): string[] {
    if (this.args.types?.length) {
      return this.args.types;
    }
    return [
      this.args.unit.root.type,
      ...this.args.unit.members.map(({ suggestion }) => suggestion.type),
    ];
  }

  get members(): MemberEntry[] {
    return this.args.unit.members.map((member) => ({
      role: member.role,
      typeLabel: getEntityTypeLabel(
        member.suggestion.type,
        member.suggestion.typeLabel,
        this.intl,
      ),
      entityText: member.suggestion.entityText,
      color: getEntityTypeColor(member.suggestion.type, this.types),
    }));
  }

  get relations(): RelationEntry[] {
    return (this.args.unit.root.relations ?? []).map((relation) => {
      const targetMember = this.args.unit.members.find(
        ({ suggestion }) =>
          suggestion.id != null && suggestion.id === relation.object.entityId,
      );
      let target: string;
      if (targetMember) {
        const label = getEntityTypeLabel(
          targetMember.suggestion.type,
          targetMember.suggestion.typeLabel,
          this.intl,
        );
        target = `${label}: ${targetMember.suggestion.entityText}`;
      } else if (relation.object.entityText) {
        target = relation.object.entityText;
      } else {
        target = relation.object.uri ?? relation.object.entityId ?? '';
      }
      return { predicate: localName(relation.predicate), target };
    });
  }

  setMemberColor = modifier(
    (element: HTMLElement, [color]: [EntityTypeColor]) => {
      element.style.setProperty('--say-entity-background', color.background);
      element.style.setProperty(
        '--say-entity-background-soft',
        color.backgroundSoft,
      );
      element.style.setProperty('--say-entity-border', color.border);
    },
  );

  @action
  accept() {
    const errorKey = this.args.onAccept(this.args.unit);
    if (errorKey) {
      this.errorMessage = this.intl.t(errorKey);
      return;
    }
    this.args.onClose();
  }

  @action
  reject() {
    console.log('Entity suggestion rejected:', this.args.unit);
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
          {{@unit.root.entityText}}
        </p>
        {{#if this.members.length}}
          <div class='au-u-margin-top-small'>
            <p class='au-u-margin-bottom-tiny'>
              <strong>{{t 'entity-discovery.members'}}:</strong>
            </p>
            <ul class='say-entity-member-list'>
              {{#each this.members as |member|}}
                <li class='say-entity-member-list__item'>
                  <span
                    class='say-entity-member-swatch say-entity-member-swatch--{{member.role}}'
                    {{this.setMemberColor member.color}}
                  ></span>
                  <span><strong>{{member.typeLabel}}:</strong>
                    {{member.entityText}}</span>
                </li>
              {{/each}}
            </ul>
          </div>
          {{#if this.relations.length}}
            <div class='au-u-margin-top-small'>
              <p class='au-u-margin-bottom-tiny'>
                <strong>{{t 'entity-discovery.relations'}}:</strong>
              </p>
              <ul class='say-entity-relation-list'>
                {{#each this.relations as |relation|}}
                  <li><code>{{relation.predicate}}</code>
                    <span
                      class='say-entity-relation-arrow'
                      aria-hidden='true'
                    ></span>
                    {{relation.target}}</li>
                {{/each}}
              </ul>
            </div>
          {{/if}}
        {{/if}}
        {{#if this.errorMessage}}
          <p class='say-entity-mention-error' role='alert'>
            {{this.errorMessage}}
          </p>
        {{/if}}
      </Modal.Body>
      <Modal.Footer>
        <AuButton
          @icon={{CheckIcon}}
          @disabled={{not this.canAccept}}
          {{on 'click' this.accept}}
        >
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
