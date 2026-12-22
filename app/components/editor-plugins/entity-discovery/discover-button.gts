import Component from '@glimmer/component';
import { tracked } from '@glimmer/tracking';
import { task } from 'ember-concurrency';
import perform from 'ember-concurrency/helpers/perform';
import { on } from '@ember/modifier';
import t from 'ember-intl/helpers/t';
import type SayController from '@lblod/ember-rdfa-editor/core/say-controller';
import AuIcon from '@appuniversum/ember-appuniversum/components/au-icon';
import { extractPlainText } from 'frontend-gelinkt-notuleren/utils/editor-plain-text';
import type { EntityDiscoveryContext } from 'frontend-gelinkt-notuleren/utils/entity-discovery-context';
import {
  setEntitySuggestions,
  type EntityRelation,
  type EntityRelationTarget,
  type EntitySuggestion,
} from 'frontend-gelinkt-notuleren/editor-plugins/entity-discovery-plugin';

type Sig = {
  Args: {
    controller: SayController;
    onDiscoveringChange?: (running: boolean) => void;
    getContext?: () => Promise<EntityDiscoveryContext[]>;
  };
};

function isOptionalString(value: unknown): value is string | null | undefined {
  return value === undefined || value === null || typeof value === 'string';
}

function isOptionalInteger(value: unknown): value is number | null | undefined {
  return (
    value === undefined ||
    value === null ||
    (typeof value === 'number' && Number.isInteger(value))
  );
}

function isRelationTarget(value: unknown): value is EntityRelationTarget {
  if (typeof value !== 'object' || value === null) {
    return false;
  }
  const target = value as Record<string, unknown>;
  return (
    isOptionalString(target.entityId) &&
    isOptionalString(target.uri) &&
    isOptionalInteger(target.start) &&
    isOptionalInteger(target.end) &&
    isOptionalString(target.entityText)
  );
}

function isRelation(value: unknown): value is EntityRelation {
  if (typeof value !== 'object' || value === null) {
    return false;
  }
  const relation = value as Record<string, unknown>;
  return (
    typeof relation.predicate === 'string' && isRelationTarget(relation.object)
  );
}

function isSuggestion(value: unknown): value is EntitySuggestion {
  if (typeof value !== 'object' || value === null) {
    return false;
  }
  const suggestion = value as Record<string, unknown>;
  return (
    isOptionalString(suggestion.id) &&
    isOptionalString(suggestion.uri) &&
    typeof suggestion.start === 'number' &&
    Number.isInteger(suggestion.start) &&
    typeof suggestion.end === 'number' &&
    Number.isInteger(suggestion.end) &&
    typeof suggestion.type === 'string' &&
    (suggestion.typeLabel === undefined ||
      typeof suggestion.typeLabel === 'string') &&
    typeof suggestion.entityText === 'string' &&
    (suggestion.relations === undefined ||
      (Array.isArray(suggestion.relations) &&
        suggestion.relations.every(isRelation)))
  );
}

function isExtractionResponse(
  value: unknown,
): value is { entities: unknown[] } {
  return (
    typeof value === 'object' &&
    value !== null &&
    Array.isArray((value as Record<string, unknown>).entities)
  );
}

async function requestEntitySuggestions(
  text: string,
  context: EntityDiscoveryContext[] | undefined,
): Promise<EntitySuggestion[]> {
  const requestBody: Record<string, unknown> = {
    text,
    target: 'entities',
  };
  if (context?.length) {
    requestBody.context = context;
  }
  const response = await fetch('/shape-ner-service/extract', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(requestBody),
  });
  if (!response.ok) {
    throw new Error(`Entity extraction failed (${response.status})`);
  }
  const data: unknown = await response.json();
  if (!isExtractionResponse(data)) {
    throw new Error('Unexpected entity extraction response');
  }
  return data.entities.filter(isSuggestion);
}

export default class DiscoverEntitiesButton extends Component<Sig> {
  @tracked errorMessage?: string;

  get controller() {
    return this.args.controller;
  }

  discover = task(async () => {
    this.errorMessage = undefined;
    this.args.onDiscoveringChange?.(true);
    try {
      const doc = this.controller.mainEditorState.doc;
      const { text } = extractPlainText(doc);
      if (!text.trim()) {
        setEntitySuggestions(this.controller, []);
        return;
      }

      const context = await this.args.getContext?.();
      const suggestions = await requestEntitySuggestions(text, context);
      if (this.controller.mainEditorState.doc !== doc) {
        // The document changed while the request was in flight, so the
        // returned character offsets no longer apply.
        return;
      }
      setEntitySuggestions(this.controller, suggestions);
    } catch (error) {
      this.errorMessage =
        error instanceof Error ? error.message : 'Entity extraction failed';
      console.error(error);
    } finally {
      this.args.onDiscoveringChange?.(false);
    }
  });

  <template>
    <div class='say-toolbar__button'>
      <button
        type='button'
        class='main {{if this.discover.isRunning "is-active is-disabled"}}'
        title={{if
          this.errorMessage
          this.errorMessage
          (t 'entity-discovery.discover')
        }}
        aria-label={{if
          this.errorMessage
          this.errorMessage
          (t 'entity-discovery.discover')
        }}
        disabled={{this.discover.isRunning}}
        {{on 'click' (perform this.discover)}}
      >
        <AuIcon @icon='search' @ariaHidden={{true}} @size='large' />
      </button>
    </div>
  </template>
}
