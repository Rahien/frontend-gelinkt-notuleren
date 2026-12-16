import Component from '@glimmer/component';
import { tracked } from '@glimmer/tracking';
import { action } from '@ember/object';
import { service } from '@ember/service';
import { modifier } from 'ember-modifier';
import { on } from '@ember/modifier';
import t from 'ember-intl/helpers/t';
import type IntlService from 'ember-intl/services/intl';
import AuIcon from '@appuniversum/ember-appuniversum/components/au-icon';
import type { SayController } from '@lblod/ember-rdfa-editor';
import {
  getEntitySuggestions,
  type EntitySuggestion,
} from 'frontend-gelinkt-notuleren/editor-plugins/entity-discovery-plugin';
import {
  getEntityTypeColor,
  getEntityTypeLabel,
  type EntityTypeColor,
} from 'frontend-gelinkt-notuleren/utils/entity-types';

type Sig = {
  Args: {
    controller: SayController;
  };
};

interface LegendEntry {
  type: string;
  label: string;
  color: EntityTypeColor;
}

export default class EntityDiscoveryLegend extends Component<Sig> {
  @service declare intl: IntlService;
  @tracked minimized = false;

  get suggestions(): EntitySuggestion[] {
    return getEntitySuggestions(this.args.controller.mainEditorView.state);
  }

  get entries(): LegendEntry[] {
    const types = [...new Set(this.suggestions.map(({ type }) => type))].sort();
    return types.map((type) => {
      const fallback = this.suggestions.find(
        (suggestion) => suggestion.type === type,
      )?.typeLabel;
      return {
        type,
        label: getEntityTypeLabel(type, fallback, this.intl),
        color: getEntityTypeColor(type, types),
      };
    });
  }

  setSwatchColor = modifier(
    (element: HTMLElement, [color]: [EntityTypeColor]) => {
      element.style.setProperty('--say-entity-background', color.background);
      element.style.setProperty('--say-entity-border', color.border);
    },
  );

  @action
  toggleMinimized() {
    this.minimized = !this.minimized;
  }

  <template>
    <div>
      {{#if this.entries.length}}
        <aside
          class='say-entity-legend
            {{if this.minimized "say-entity-legend--minimized"}}'
          aria-label={{t 'entity-discovery.legend'}}
        >
          <button
            type='button'
            class='say-entity-legend__toggle'
            aria-expanded={{if this.minimized 'false' 'true'}}
            title={{if
              this.minimized
              (t 'entity-discovery.expand-legend')
              (t 'entity-discovery.minimize-legend')
            }}
            {{on 'click' this.toggleMinimized}}
          >
            <span>{{t 'entity-discovery.legend'}}</span>
            <AuIcon
              @icon={{if this.minimized 'chevron-up' 'chevron-down'}}
              @ariaHidden={{true}}
            />
          </button>
          {{#unless this.minimized}}
            <ul class='say-entity-legend__list'>
              {{#each this.entries as |entry|}}
                <li class='say-entity-legend__item'>
                  <span
                    class='say-entity-legend__swatch'
                    {{this.setSwatchColor entry.color}}
                  ></span>
                  <span>{{entry.label}}</span>
                </li>
              {{/each}}
            </ul>
          {{/unless}}
        </aside>
      {{/if}}
    </div>
  </template>
}
