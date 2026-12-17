import Component from '@glimmer/component';
import { action } from '@ember/object';
import { service } from '@ember/service';
import { fn } from '@ember/helper';
import { on } from '@ember/modifier';
import { htmlSafe } from '@ember/template';
import t from 'ember-intl/helpers/t';
import type IntlService from 'ember-intl/services/intl';
import type { SayController } from '@lblod/ember-rdfa-editor';
import {
  closeEntityClickStack,
  getEntityClickStack,
  getEntitySuggestions,
  getEntityTooltip,
  setHoveredEntityUnit,
  setSelectedEntityUnit,
  type EntityUnit,
} from 'frontend-gelinkt-notuleren/editor-plugins/entity-discovery-plugin';
import {
  getEntityTypeColor,
  getEntityTypeLabel,
} from 'frontend-gelinkt-notuleren/utils/entity-types';

type Sig = {
  Args: {
    controller: SayController;
  };
};

interface StackEntry {
  unit: EntityUnit;
  label: string;
  text: string;
  memberCount: number;
  swatchStyle: string;
}

export default class EntityDiscoveryOverlay extends Component<Sig> {
  @service declare intl: IntlService;

  get tooltip(): { label: string; style: string } | null {
    const tooltip = getEntityTooltip(this.args.controller.mainEditorState);
    if (!tooltip) {
      return null;
    }
    return {
      label: getEntityTypeLabel(
        tooltip.suggestion.type,
        tooltip.suggestion.typeLabel,
        this.intl,
      ),
      style: `left: ${tooltip.x}px; top: ${tooltip.y}px;`,
    };
  }

  get stackStyle(): string {
    const stack = getEntityClickStack(this.args.controller.mainEditorState);
    if (!stack) {
      return '';
    }
    return `left: ${stack.x}px; top: ${stack.y}px;`;
  }

  get stackEntries(): StackEntry[] {
    const state = this.args.controller.mainEditorState;
    const stack = getEntityClickStack(state);
    if (!stack) {
      return [];
    }
    const types = getEntitySuggestions(state).map(({ type }) => type);
    return stack.units.map((unit) => {
      const color = getEntityTypeColor(unit.root.type, types);
      return {
        unit,
        label: getEntityTypeLabel(
          unit.root.type,
          unit.root.typeLabel,
          this.intl,
        ),
        text: unit.root.entityText,
        memberCount: unit.members.length,
        swatchStyle: [
          `--say-entity-background: ${color.background}`,
          `--say-entity-border: ${color.border}`,
        ].join('; '),
      };
    });
  }

  @action
  hoverUnit(unit: EntityUnit) {
    setHoveredEntityUnit(this.args.controller, unit.id);
  }

  @action
  leaveUnit() {
    setHoveredEntityUnit(this.args.controller, null);
  }

  @action
  selectUnit(unit: EntityUnit) {
    setSelectedEntityUnit(this.args.controller, unit);
  }

  @action
  closeStack() {
    closeEntityClickStack(this.args.controller);
  }

  <template>
    {{#if this.tooltip}}
      <div
        class='say-entity-tooltip'
        style={{htmlSafe this.tooltip.style}}
      >{{this.tooltip.label}}</div>
    {{/if}}
    {{#if this.stackEntries.length}}
      <button
        type='button'
        class='say-entity-stack-backdrop'
        aria-label={{t 'entity-discovery.close'}}
        {{on 'click' this.closeStack}}
      ></button>
      <div class='say-entity-stack' style={{htmlSafe this.stackStyle}}>
        <p class='say-entity-stack__title'>
          {{t 'entity-discovery.overlapping-suggestions'}}
        </p>
        <ul class='say-entity-stack__list'>
          {{#each this.stackEntries as |entry|}}
            <li>
              <button
                type='button'
                class='say-entity-stack__item'
                {{on 'mouseenter' (fn this.hoverUnit entry.unit)}}
                {{on 'mouseleave' this.leaveUnit}}
                {{on 'click' (fn this.selectUnit entry.unit)}}
              >
                <span
                  class='say-entity-stack__swatch'
                  style={{htmlSafe entry.swatchStyle}}
                ></span>
                <span class='say-entity-stack__label'>{{entry.label}}</span>
                <span class='say-entity-stack__text'>{{entry.text}}</span>
                {{#if entry.memberCount}}
                  <span
                    class='say-entity-stack__count'
                  >+{{entry.memberCount}}</span>
                {{/if}}
              </button>
            </li>
          {{/each}}
        </ul>
      </div>
    {{/if}}
  </template>
}
