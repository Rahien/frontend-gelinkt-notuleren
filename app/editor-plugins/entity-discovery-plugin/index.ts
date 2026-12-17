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
  type EntityTypeColor,
} from 'frontend-gelinkt-notuleren/utils/entity-types';
import {
  buildEntityUnits,
  findUnitsAtOffset,
  getUnitSpans,
  type EntitySuggestion,
  type EntityUnit,
  type EntityUnitMember,
  type EntityUnitMemberRole,
} from 'frontend-gelinkt-notuleren/utils/entity-units';

export type {
  EntityRelation,
  EntityRelationTarget,
  EntitySuggestion,
  EntityUnit,
  EntityUnitMember,
  EntityUnitMemberRole,
} from 'frontend-gelinkt-notuleren/utils/entity-units';

export interface EntityDiscoveryLabels {
  getEntityTypeLabel?: (type: string, fallback?: string) => string;
}

export interface EntityTooltip {
  unit: EntityUnit;
  x: number;
  y: number;
}

export interface EntityClickStack {
  units: EntityUnit[];
  x: number;
  y: number;
}

interface EntityTooltipState {
  unitId: string;
  x: number;
  y: number;
}

interface EntityClickStackState {
  unitIds: string[];
  x: number;
  y: number;
}

interface EntityDiscoveryState {
  suggestions: EntitySuggestion[];
  units: EntityUnit[];
  decorations: DecorationSet;
  selectedUnit: EntityUnit | null;
  hoveredUnitId: string | null;
  tooltip: EntityTooltipState | null;
  stack: EntityClickStackState | null;
  turtle: string;
}

interface EntityDiscoveryMeta {
  suggestions?: EntitySuggestion[];
  selectedUnit?: EntityUnit | null;
  hoveredUnitId?: string | null;
  tooltip?: EntityTooltipState | null;
  stack?: EntityClickStackState | null;
  turtle?: string;
}

interface DecorationOptions {
  hoveredUnitId: string | null;
  selectedUnitId: string | null;
  dimOthers: boolean;
}

interface DocSpan {
  from: number;
  to: number;
}

interface ResolvedMember {
  member: EntityUnitMember;
  span: DocSpan;
  label: string;
  color: EntityTypeColor;
}

interface ResolvedUnit {
  unit: EntityUnit;
  rootSpan: DocSpan;
  members: ResolvedMember[];
  allSpans: DocSpan[];
  label: string;
  color: EntityTypeColor;
}

interface MarkerSpan {
  unit: EntityUnit;
  role: 'root' | EntityUnitMemberRole;
  member?: EntityUnitMember;
  from: number;
  to: number;
  label: string;
  color: EntityTypeColor;
  type: string;
}

interface MarkerEvent {
  span: MarkerSpan;
  kind: 'start' | 'end';
  pos: number;
  side: number;
}

type EntityDiscoveryBaseState = Omit<EntityDiscoveryState, 'decorations'>;

const UNIT_ATTRIBUTE = 'data-entity-unit';
const MEMBER_ATTRIBUTE = 'data-entity-member';
const MARKER_ATTRIBUTE = 'data-entity-marker';

export const entityDiscoveryPluginKey = new PluginKey<EntityDiscoveryState>(
  'entity-discovery-plugin',
);

function suggestionTypeLabel(
  suggestion: EntitySuggestion,
  labels: EntityDiscoveryLabels,
): string {
  return (
    labels.getEntityTypeLabel?.(suggestion.type, suggestion.typeLabel) ??
    getEntityTypeLabel(suggestion.type, suggestion.typeLabel)
  );
}

function colorStyle(color: EntityTypeColor): string {
  return [
    `--say-entity-background: ${color.background}`,
    `--say-entity-background-soft: ${color.backgroundSoft}`,
    `--say-entity-background-hover: ${color.backgroundHover}`,
    `--say-entity-border: ${color.border}`,
    `--say-entity-border-hover: ${color.borderHover}`,
  ].join('; ');
}

function resolveSuggestionSpan(
  suggestion: EntitySuggestion,
  textLength: number,
  positions: (number | null)[],
): DocSpan | null {
  if (
    !Number.isInteger(suggestion.start) ||
    !Number.isInteger(suggestion.end)
  ) {
    return null;
  }
  const start = Math.max(0, suggestion.start);
  const end = Math.min(textLength, suggestion.end);
  if (start >= end) {
    return null;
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
    return null;
  }

  const from = positions[firstChar];
  const lastPosition = positions[lastChar];
  if (from == null || lastPosition == null) {
    return null;
  }
  const to = lastPosition + 1;
  if (from >= to) {
    return null;
  }
  return { from, to };
}

function createDecorations(
  doc: PNode,
  units: EntityUnit[],
  labels: EntityDiscoveryLabels,
  options: DecorationOptions,
): DecorationSet {
  const { text, positions } = extractPlainText(doc);
  const types = [
    ...new Set(
      units.flatMap((unit) =>
        [unit.root, ...unit.members.map((member) => member.suggestion)].map(
          ({ type }) => type,
        ),
      ),
    ),
  ].sort();

  const resolvedUnits: ResolvedUnit[] = [];
  for (const unit of units) {
    const rootSpan = resolveSuggestionSpan(unit.root, text.length, positions);
    if (!rootSpan) {
      continue;
    }
    const members: ResolvedMember[] = [];
    for (const member of unit.members) {
      const span = resolveSuggestionSpan(
        member.suggestion,
        text.length,
        positions,
      );
      if (!span) {
        continue;
      }
      members.push({
        member,
        span,
        label: suggestionTypeLabel(member.suggestion, labels),
        color: getEntityTypeColor(member.suggestion.type, types),
      });
    }
    resolvedUnits.push({
      unit,
      rootSpan,
      members,
      allSpans: [rootSpan, ...members.map(({ span }) => span)],
      label: suggestionTypeLabel(unit.root, labels),
      color: getEntityTypeColor(unit.root.type, types),
    });
  }

  const overlapsAnother = resolvedUnits.map((unit, index) =>
    resolvedUnits.some(
      (other, otherIndex) =>
        index !== otherIndex &&
        unit.allSpans.some((span) =>
          other.allSpans.some(
            (otherSpan) => span.from < otherSpan.to && otherSpan.from < span.to,
          ),
        ),
    ),
  );
  const markedUnits = resolvedUnits.filter(
    (resolved, index) =>
      overlapsAnother[index] || resolved.unit.members.length > 0,
  );
  const markedIds = new Set(markedUnits.map(({ unit }) => unit.id));

  const markerSpans: MarkerSpan[] = [];
  for (const resolved of markedUnits) {
    markerSpans.push({
      unit: resolved.unit,
      role: 'root',
      from: resolved.rootSpan.from,
      to: resolved.rootSpan.to,
      label: resolved.label,
      color: resolved.color,
      type: resolved.unit.root.type,
    });
    for (const resolvedMember of resolved.members) {
      markerSpans.push({
        unit: resolved.unit,
        role: resolvedMember.member.role,
        member: resolvedMember.member,
        from: resolvedMember.span.from,
        to: resolvedMember.span.to,
        label: resolvedMember.label,
        color: resolvedMember.color,
        type: resolvedMember.member.suggestion.type,
      });
    }
  }

  const markerEvents: MarkerEvent[] = markerSpans
    .flatMap((span) => [
      { span, kind: 'start' as const, pos: span.from, side: 0 },
      { span, kind: 'end' as const, pos: span.to, side: 0 },
    ])
    .sort(compareMarkerEvents);
  let lastPos: number | null = null;
  let rank = 0;
  for (const event of markerEvents) {
    if (event.pos !== lastPos) {
      lastPos = event.pos;
      rank = 0;
    }
    event.side = -100000 + rank;
    rank++;
  }

  const decorations: Decoration[] = [];
  for (const resolved of resolvedUnits) {
    const { unit } = resolved;
    if (markedIds.has(unit.id)) {
      continue;
    }
    const isActive =
      unit.id === options.hoveredUnitId || unit.id === options.selectedUnitId;
    const isDimmed =
      options.dimOthers &&
      options.hoveredUnitId != null &&
      unit.id !== options.hoveredUnitId;
    const classes = ['say-entity-suggestion'];
    if (isActive) {
      classes.push('say-entity-suggestion--active');
    }
    if (isDimmed) {
      classes.push('say-entity-suggestion--dimmed');
    }

    decorations.push(
      Decoration.inline(resolved.rootSpan.from, resolved.rootSpan.to, {
        nodeName: 'span',
        class: classes.join(' '),
        [UNIT_ATTRIBUTE]: unit.id,
        'data-entity-type': unit.root.type,
        'data-entity-type-label': resolved.label,
        style: colorStyle(resolved.color),
      }),
    );
  }

  for (const event of markerEvents) {
    decorations.push(
      Decoration.widget(
        event.pos,
        (view) => createMarkerElement(view, event.span, event.kind),
        {
          side: event.side,
          key: markerKey(event.span, event.kind),
          stopEvent: markerStopEvent,
        },
      ),
    );
  }

  return DecorationSet.create(doc, decorations);
}

function markerStopEvent(event: Event): boolean {
  return event.type === 'mousedown' || event.type === 'click';
}

function compareMarkerEvents(a: MarkerEvent, b: MarkerEvent): number {
  if (a.pos !== b.pos) {
    return a.pos - b.pos;
  }
  if (a.kind !== b.kind) {
    return a.kind === 'end' ? -1 : 1;
  }
  if (a.kind === 'start' && a.span.to !== b.span.to) {
    return b.span.to - a.span.to;
  }
  if (a.kind === 'end' && a.span.from !== b.span.from) {
    return b.span.from - a.span.from;
  }
  const aIsRoot = a.span.role === 'root' ? 0 : 1;
  const bIsRoot = b.span.role === 'root' ? 0 : 1;
  if (aIsRoot !== bIsRoot) {
    return a.kind === 'start' ? aIsRoot - bIsRoot : bIsRoot - aIsRoot;
  }
  if (a.span.unit.id !== b.span.unit.id) {
    return a.span.unit.id.localeCompare(b.span.unit.id);
  }
  if (a.span.role !== b.span.role) {
    return a.span.role.localeCompare(b.span.role);
  }
  return (a.span.member?.index ?? -1) - (b.span.member?.index ?? -1);
}

function markerKey(span: MarkerSpan, kind: 'start' | 'end'): string {
  return `entity-marker-${kind}-${span.unit.id}-${span.role}-${span.member?.index ?? 'root'}`;
}

function createMarkerElement(
  view: EditorView,
  marker: MarkerSpan,
  kind: 'start' | 'end',
): HTMLElement {
  const element = document.createElement('span');
  element.className = `say-entity-marker say-entity-marker--${kind}`;
  element.setAttribute('contenteditable', 'false');
  element.setAttribute(UNIT_ATTRIBUTE, marker.unit.id);
  element.setAttribute(MARKER_ATTRIBUTE, kind);
  if (marker.member) {
    element.setAttribute(MEMBER_ATTRIBUTE, marker.role);
  }
  element.setAttribute('data-entity-type', marker.type);
  element.setAttribute('title', marker.label);
  element.setAttribute('style', colorStyle(marker.color));
  if (kind === 'start') {
    element.textContent = `▸ ${marker.label}`;
  } else {
    element.textContent = '◂';
    element.setAttribute('aria-label', marker.label);
  }
  element.addEventListener('mousedown', (event) => {
    event.preventDefault();
    event.stopPropagation();
  });
  element.addEventListener('click', (event) => {
    event.preventDefault();
    event.stopPropagation();
    selectUnit(view, marker.unit);
  });
  return element;
}

function applyDecorations(
  doc: PNode,
  state: EntityDiscoveryBaseState,
  labels: EntityDiscoveryLabels,
): EntityDiscoveryState {
  return {
    ...state,
    decorations: createDecorations(doc, state.units, labels, {
      hoveredUnitId: state.hoveredUnitId,
      selectedUnitId: state.selectedUnit?.id ?? null,
      dimOthers: state.stack != null && state.hoveredUnitId != null,
    }),
  };
}

function selectUnit(view: EditorView, unit: EntityUnit) {
  view.dispatch(
    view.state.tr.setMeta(entityDiscoveryPluginKey, {
      selectedUnit: unit,
      stack: null,
      hoveredUnitId: null,
      tooltip: null,
    } satisfies EntityDiscoveryMeta),
  );
}

function closestElement(target: EventTarget | null): Element | null {
  if (target instanceof Element) {
    return target;
  }
  if (target instanceof Node) {
    return target.parentElement;
  }
  return null;
}

function findUnitId(target: EventTarget | null): string | null {
  const element = closestElement(target)?.closest<HTMLElement>(
    `[${UNIT_ATTRIBUTE}]`,
  );
  return element?.dataset.entityUnit ?? null;
}

function textOffsetAtClick(
  view: EditorView,
  event: MouseEvent,
  targetUnit: EntityUnit,
): number | null {
  const coords = view.posAtCoords({ left: event.clientX, top: event.clientY });
  if (!coords) {
    return null;
  }
  const { positions } = extractPlainText(view.state.doc);
  let offset: number | null = null;
  let lastBefore: number | null = null;
  for (let index = 0; index < positions.length; index++) {
    const position = positions[index];
    if (position == null) {
      continue;
    }
    if (position === coords.pos) {
      offset = index;
      break;
    }
    if (position < coords.pos) {
      lastBefore = index;
    } else {
      break;
    }
  }
  if (offset == null) {
    offset = lastBefore;
  }
  if (offset == null) {
    return null;
  }
  const spans = getUnitSpans(targetUnit);
  const contains = (candidate: number) =>
    spans.some((span) => candidate >= span.start && candidate < span.end);
  if (contains(offset)) {
    return offset;
  }
  if (offset > 0 && contains(offset - 1)) {
    return offset - 1;
  }
  return offset;
}

function updateHover(
  view: EditorView,
  unitId: string | null,
  event?: MouseEvent,
) {
  const state = entityDiscoveryPluginKey.getState(view.state);
  if (!state || state.hoveredUnitId === unitId) {
    return;
  }
  if (!unitId) {
    view.dispatch(
      view.state.tr.setMeta(entityDiscoveryPluginKey, {
        hoveredUnitId: null,
        tooltip: null,
      } satisfies EntityDiscoveryMeta),
    );
    return;
  }
  if (!state.units.some(({ id }) => id === unitId)) {
    return;
  }
  view.dispatch(
    view.state.tr.setMeta(entityDiscoveryPluginKey, {
      hoveredUnitId: unitId,
      tooltip: {
        unitId,
        x: event?.clientX ?? 0,
        y: event?.clientY ?? 0,
      },
    } satisfies EntityDiscoveryMeta),
  );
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
          units: [],
          decorations: DecorationSet.empty,
          selectedUnit: null,
          hoveredUnitId: null,
          tooltip: null,
          stack: null,
          turtle: '',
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
          return applyDecorations(
            newState.doc,
            {
              suggestions: meta.suggestions,
              units: buildEntityUnits(meta.suggestions),
              selectedUnit: null,
              hoveredUnitId: null,
              tooltip: null,
              stack: null,
              turtle: meta.turtle ?? '',
            },
            labels,
          );
        }
        if (meta) {
          const next: EntityDiscoveryBaseState = {
            suggestions: value.suggestions,
            units: value.units,
            selectedUnit: value.selectedUnit,
            hoveredUnitId: value.hoveredUnitId,
            tooltip: value.tooltip,
            stack: value.stack,
            turtle: value.turtle,
          };
          let changed = false;
          if ('selectedUnit' in meta) {
            next.selectedUnit = meta.selectedUnit ?? null;
            if (next.selectedUnit) {
              next.stack = null;
              next.hoveredUnitId = null;
              next.tooltip = null;
            }
            changed = true;
          }
          if ('hoveredUnitId' in meta) {
            next.hoveredUnitId = meta.hoveredUnitId ?? null;
            changed = true;
          }
          if ('tooltip' in meta) {
            next.tooltip = meta.tooltip ?? null;
            changed = true;
          }
          if ('stack' in meta) {
            next.stack = meta.stack ?? null;
            changed = true;
          }
          if ('turtle' in meta) {
            next.turtle = meta.turtle ?? '';
            changed = true;
          }
          if (changed) {
            return applyDecorations(newState.doc, next, labels);
          }
        }
        if (tr.docChanged) {
          // The stored offsets belong to the previous document.
          return {
            suggestions: [],
            units: [],
            decorations: DecorationSet.empty,
            selectedUnit: null,
            hoveredUnitId: null,
            tooltip: null,
            stack: null,
            turtle: '',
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
          const state = entityDiscoveryPluginKey.getState(view.state);
          if (!state) {
            return false;
          }
          const unitId = findUnitId(event.target);
          if (!unitId) {
            return false;
          }
          const targetUnit = state.units.find(({ id }) => id === unitId);
          if (!targetUnit) {
            return false;
          }
          const offset = textOffsetAtClick(view, event, targetUnit);
          if (offset == null) {
            selectUnit(view, targetUnit);
            return false;
          }
          const candidates = findUnitsAtOffset(state.units, offset);
          const units = candidates.length ? candidates : [targetUnit];
          const [onlyUnit] = units;
          if (units.length === 1 && onlyUnit) {
            selectUnit(view, onlyUnit);
          } else {
            view.dispatch(
              view.state.tr.setMeta(entityDiscoveryPluginKey, {
                stack: {
                  unitIds: units.map(({ id }) => id),
                  x: event.clientX,
                  y: event.clientY,
                },
                selectedUnit: null,
                hoveredUnitId: null,
                tooltip: null,
              } satisfies EntityDiscoveryMeta),
            );
          }
          return false;
        },
        mouseover(view, event) {
          const unitId = findUnitId(event.target);
          updateHover(view, unitId, event);
          return false;
        },
        mouseleave(view) {
          updateHover(view, null);
          return false;
        },
      },
    },
  });
}

const NO_SUGGESTIONS: EntitySuggestion[] = [];
const NO_UNITS: EntityUnit[] = [];

export function getEntitySuggestions(state: EditorState): EntitySuggestion[] {
  return (
    entityDiscoveryPluginKey.getState(state)?.suggestions ?? NO_SUGGESTIONS
  );
}

export function getEntityUnits(state: EditorState): EntityUnit[] {
  return entityDiscoveryPluginKey.getState(state)?.units ?? NO_UNITS;
}

export function getSelectedEntityUnit(state: EditorState): EntityUnit | null {
  return entityDiscoveryPluginKey.getState(state)?.selectedUnit ?? null;
}

export function getEntityTooltip(state: EditorState): EntityTooltip | null {
  const pluginState = entityDiscoveryPluginKey.getState(state);
  if (!pluginState?.tooltip) {
    return null;
  }
  const unit = pluginState.units.find(
    ({ id }) => id === pluginState.tooltip?.unitId,
  );
  if (!unit) {
    return null;
  }
  return { unit, x: pluginState.tooltip.x, y: pluginState.tooltip.y };
}

export function getEntityClickStack(
  state: EditorState,
): EntityClickStack | null {
  const pluginState = entityDiscoveryPluginKey.getState(state);
  if (!pluginState?.stack) {
    return null;
  }
  const units = pluginState.stack.unitIds
    .map((id) => pluginState.units.find((unit) => unit.id === id))
    .filter((unit): unit is EntityUnit => unit != null);
  if (!units.length) {
    return null;
  }
  return { units, x: pluginState.stack.x, y: pluginState.stack.y };
}

export function getEntityDiscoveryTurtle(state: EditorState): string {
  return entityDiscoveryPluginKey.getState(state)?.turtle ?? '';
}

export function setEntitySuggestions(
  controller: SayController,
  suggestions: EntitySuggestion[],
  turtle = '',
) {
  controller.withTransaction(
    (tr) =>
      tr.setMeta(entityDiscoveryPluginKey, {
        suggestions,
        turtle,
      } satisfies EntityDiscoveryMeta),
    { view: controller.mainEditorView },
  );
}

export function setSelectedEntityUnit(
  controller: SayController,
  unit: EntityUnit | null,
) {
  controller.withTransaction(
    (tr) =>
      tr.setMeta(entityDiscoveryPluginKey, {
        selectedUnit: unit,
      } satisfies EntityDiscoveryMeta),
    { view: controller.mainEditorView },
  );
}

export function setHoveredEntityUnit(
  controller: SayController,
  unitId: string | null,
) {
  controller.withTransaction(
    (tr) =>
      tr.setMeta(entityDiscoveryPluginKey, {
        hoveredUnitId: unitId,
        tooltip: null,
      } satisfies EntityDiscoveryMeta),
    { view: controller.mainEditorView },
  );
}

export function closeEntityClickStack(controller: SayController) {
  controller.withTransaction(
    (tr) =>
      tr.setMeta(entityDiscoveryPluginKey, {
        stack: null,
        hoveredUnitId: null,
        tooltip: null,
      } satisfies EntityDiscoveryMeta),
    { view: controller.mainEditorView },
  );
}
