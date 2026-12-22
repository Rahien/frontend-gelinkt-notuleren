import Component from '@glimmer/component';
import { service } from '@ember/service';
import { htmlSafe } from '@ember/template';
import type IntlService from 'ember-intl/services/intl';
import type { SayController } from '@lblod/ember-rdfa-editor';
import { getEntityTooltip } from 'frontend-gelinkt-notuleren/editor-plugins/entity-discovery-plugin';
import { getEntityTypeLabel } from 'frontend-gelinkt-notuleren/utils/entity-types';

type Sig = {
  Args: {
    controller: SayController;
  };
};

export default class EntityDiscoveryOverlay extends Component<Sig> {
  @service declare intl: IntlService;

  get tooltip(): { label: string; style: string } | null {
    const state = this.args.controller.mainEditorState;
    const tooltip = getEntityTooltip(state);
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

  <template>
    {{#if this.tooltip}}
      <div
        class='say-entity-tooltip'
        style={{htmlSafe this.tooltip.style}}
      >{{this.tooltip.label}}</div>
    {{/if}}
  </template>
}
