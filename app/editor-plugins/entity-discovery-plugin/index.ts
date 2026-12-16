import {
  Decoration,
  DecorationSet,
  PluginKey,
  ProsePlugin,
  type EditorState,
  type PNode,
  type SayController,
  type Transaction,
} from '@lblod/ember-rdfa-editor';
import { extractPlainText } from 'frontend-gelinkt-notuleren/utils/editor-plain-text';
import {
  getEntityTypeColor,
  getEntityTypeLabel,
} from 'frontend-gelinkt-notuleren/utils/entity-types';

export interface EntitySuggestion {
  start: number;
  end: number;
  type: string;
  typeLabel?: string;
  entityText: string;
}

export interface EntityDiscoveryLabels {
  getEntityTypeLabel?: (type: string, fallback?: string) => string;
}

interface EntityDiscoveryState {
  suggestions: EntitySuggestion[];
  decorations: DecorationSet;
  selectedSuggestion: EntitySuggestion | null;
}

interface EntityDiscoveryMeta {
  suggestions?: EntitySuggestion[];
  selectedSuggestion?: EntitySuggestion | null;
}

const SUGGESTION_ATTRIBUTE = 'data-entity-suggestion';

export const entityDiscoveryPluginKey = new PluginKey<EntityDiscoveryState>(
  'entity-discovery-plugin',
);

function createDecorations(
  doc: PNode,
  suggestions: EntitySuggestion[],
  labels: EntityDiscoveryLabels,
): DecorationSet {
  const { text, positions } = extractPlainText(doc);
  const decorations: Decoration[] = [];
  const types = [...new Set(suggestions.map(({ type }) => type))].sort();

  suggestions.forEach((suggestion, index) => {
    if (
      !Number.isInteger(suggestion.start) ||
      !Number.isInteger(suggestion.end)
    ) {
      return;
    }

    const start = Math.max(0, suggestion.start);
    const end = Math.min(text.length, suggestion.end);
    if (start >= end) {
      return;
    }

    // Skip inserted block separators at the edges of the entity span.
    let firstChar = start;
    while (firstChar < end && positions[firstChar] == null) {
      firstChar++;
    }
    let lastChar = end - 1;
    while (lastChar >= start && positions[lastChar] == null) {
      lastChar--;
    }
    if (firstChar >= end || lastChar < start) {
      return;
    }

    const from = positions[firstChar];
    const lastPosition = positions[lastChar];
    if (from == null || lastPosition == null) {
      return;
    }
    const to = lastPosition + 1;
    if (from >= to) {
      return;
    }

    const suggestionId = String(index);
    const color = getEntityTypeColor(suggestion.type, types);
    const typeLabel =
      labels.getEntityTypeLabel?.(suggestion.type, suggestion.typeLabel) ??
      getEntityTypeLabel(suggestion.type, suggestion.typeLabel);
    decorations.push(
      Decoration.inline(from, to, {
        class: 'say-entity-suggestion',
        [SUGGESTION_ATTRIBUTE]: suggestionId,
        'data-entity-type': suggestion.type,
        'data-entity-type-label': typeLabel,
        style: [
          `--say-entity-background: ${color.background}`,
          `--say-entity-background-hover: ${color.backgroundHover}`,
          `--say-entity-border: ${color.border}`,
          `--say-entity-border-hover: ${color.borderHover}`,
        ].join('; '),
      }),
    );
  });

  return DecorationSet.create(doc, decorations);
}

function findSuggestionId(target: EventTarget | null): string | null {
  if (!(target instanceof Element)) {
    return null;
  }
  const element = target.closest<HTMLElement>(`[${SUGGESTION_ATTRIBUTE}]`);
  return element?.dataset.entitySuggestion ?? null;
}

export function entityDiscoveryPlugin(
  labels: EntityDiscoveryLabels,
): ProsePlugin<EntityDiscoveryState> {
  return new ProsePlugin<EntityDiscoveryState>({
    key: entityDiscoveryPluginKey,
    state: {
      init(): EntityDiscoveryState {
        return {
          suggestions: [],
          decorations: DecorationSet.empty,
          selectedSuggestion: null,
        };
      },
      apply(
        tr: Transaction,
        value: EntityDiscoveryState,
        _oldState: EditorState,
        newState: EditorState,
      ): EntityDiscoveryState {
        const meta = tr.getMeta(entityDiscoveryPluginKey) as
          | EntityDiscoveryMeta
          | undefined;
        if (meta && 'suggestions' in meta && meta.suggestions) {
          return {
            suggestions: meta.suggestions,
            decorations: createDecorations(
              newState.doc,
              meta.suggestions,
              labels,
            ),
            selectedSuggestion: null,
          };
        }
        if (meta && 'selectedSuggestion' in meta) {
          return {
            ...value,
            selectedSuggestion: meta.selectedSuggestion ?? null,
          };
        }
        if (tr.docChanged) {
          // The stored offsets belong to the previous document.
          return {
            suggestions: [],
            decorations: DecorationSet.empty,
            selectedSuggestion: null,
          };
        }
        return value;
      },
    },
    props: {
      decorations(state) {
        return entityDiscoveryPluginKey.getState(state)?.decorations;
      },
      handleDOMEvents: {
        click(view, event) {
          const suggestionId = findSuggestionId(event.target);
          if (!suggestionId) {
            return false;
          }
          const suggestions =
            entityDiscoveryPluginKey.getState(view.state)?.suggestions ?? [];
          const suggestion = suggestions[Number(suggestionId)];
          if (!suggestion) {
            return false;
          }
          view.dispatch(
            view.state.tr.setMeta(entityDiscoveryPluginKey, {
              selectedSuggestion: suggestion,
            } satisfies EntityDiscoveryMeta),
          );
          return false;
        },
      },
    },
  });
}

const NO_SUGGESTIONS: EntitySuggestion[] = [];

export function getEntitySuggestions(state: EditorState): EntitySuggestion[] {
  return (
    entityDiscoveryPluginKey.getState(state)?.suggestions ?? NO_SUGGESTIONS
  );
}

export function getSelectedEntitySuggestion(
  state: EditorState,
): EntitySuggestion | null {
  return entityDiscoveryPluginKey.getState(state)?.selectedSuggestion ?? null;
}

export function setEntitySuggestions(
  controller: SayController,
  suggestions: EntitySuggestion[],
) {
  controller.withTransaction(
    (tr) =>
      tr.setMeta(entityDiscoveryPluginKey, {
        suggestions,
      } satisfies EntityDiscoveryMeta),
    { view: controller.mainEditorView },
  );
}

export function setSelectedEntitySuggestion(
  controller: SayController,
  suggestion: EntitySuggestion | null,
) {
  controller.withTransaction(
    (tr) =>
      tr.setMeta(entityDiscoveryPluginKey, {
        selectedSuggestion: suggestion,
      } satisfies EntityDiscoveryMeta),
    { view: controller.mainEditorView },
  );
}
