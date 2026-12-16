import {
  Decoration,
  DecorationSet,
  PluginKey,
  ProsePlugin,
  type EditorState,
  type EditorView,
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
  approve: string;
  reject: string;
  getEntityTypeLabel?: (type: string, fallback?: string) => string;
}

interface EntityDiscoveryState {
  suggestions: EntitySuggestion[];
  decorations: DecorationSet;
}

interface EntityDiscoveryMeta {
  suggestions: EntitySuggestion[];
}

const SUGGESTION_ATTRIBUTE = 'data-entity-suggestion';
const ACTIONS_CLASS = 'say-entity-suggestion__actions';

export const entityDiscoveryPluginKey = new PluginKey<EntityDiscoveryState>(
  'entity-discovery-plugin',
);

function createActionsElement(
  suggestionId: string,
  labels: EntityDiscoveryLabels,
): HTMLElement {
  const container = document.createElement('span');
  container.className = ACTIONS_CLASS;
  container.dataset.entitySuggestion = suggestionId;
  container.contentEditable = 'false';

  const approve = document.createElement('button');
  approve.type = 'button';
  approve.className =
    'say-entity-suggestion__action say-entity-suggestion__action--approve';
  approve.title = labels.approve;
  approve.setAttribute('aria-label', labels.approve);
  approve.textContent = '✓';

  const reject = document.createElement('button');
  reject.type = 'button';
  reject.className =
    'say-entity-suggestion__action say-entity-suggestion__action--reject';
  reject.title = labels.reject;
  reject.setAttribute('aria-label', labels.reject);
  reject.textContent = '×';

  container.append(approve, reject);
  return container;
}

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
      Decoration.inline(
        from,
        to,
        {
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
        },
        { suggestion },
      ),
      Decoration.widget(to, () => createActionsElement(suggestionId, labels), {
        side: 1,
        ignoreSelection: true,
        stopEvent: (event) =>
          event.type === 'mousedown' || event.type === 'click',
        key: `entity-suggestion-actions-${suggestionId}-${from}-${to}`,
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

function showActionsFor(view: EditorView, suggestionId: string) {
  view.dom
    .querySelectorAll<HTMLElement>(`.${ACTIONS_CLASS}`)
    .forEach((actions) => {
      actions.classList.toggle(
        'is-visible',
        actions.dataset.entitySuggestion === suggestionId,
      );
    });
}

function hideActions(view: EditorView) {
  view.dom
    .querySelectorAll<HTMLElement>(`.${ACTIONS_CLASS}`)
    .forEach((actions) => {
      actions.classList.remove('is-visible');
    });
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
        if (meta) {
          return {
            suggestions: meta.suggestions,
            decorations: createDecorations(
              newState.doc,
              meta.suggestions,
              labels,
            ),
          };
        }
        if (tr.docChanged) {
          // The stored offsets belong to the previous document.
          return {
            suggestions: [],
            decorations: DecorationSet.empty,
          };
        }
        return value;
      },
    },
    view() {
      return {
        update(view, prevState) {
          if (prevState.doc !== view.state.doc) {
            hideActions(view);
          }
        },
      };
    },
    props: {
      decorations(state) {
        return entityDiscoveryPluginKey.getState(state)?.decorations;
      },
      handleDOMEvents: {
        mouseover(view, event) {
          const suggestionId = findSuggestionId(event.target);
          if (suggestionId) {
            showActionsFor(view, suggestionId);
          } else {
            hideActions(view);
          }
          return false;
        },
        mouseleave(view) {
          hideActions(view);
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
