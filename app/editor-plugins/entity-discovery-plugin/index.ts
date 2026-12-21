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
  type EntitySuggestion,
  type EntityUnit,
  type EntityUnitMember,
  type EntityUnitMemberRole,
} from 'frontend-gelinkt-notuleren/utils/entity-units';
import {
  createEntityMentionAttrs,
  getEntityMentionDecisionUri,
  getEntityMentionEntityUri,
} from 'frontend-gelinkt-notuleren/editor-plugins/entity-mention';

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
  suggestion: EntitySuggestion;
  x: number;
  y: number;
}

export interface EntityClickStack {
  units: EntityUnit[];
  x: number;
  y: number;
}

interface EntityTooltipState {
  targetId: string;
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
  selectedTargetId: string | null;
  hoveredTargetId: string | null;
  tooltip: EntityTooltipState | null;
  stack: EntityClickStackState | null;
  turtle: string;
}

interface EntityDiscoveryMeta {
  suggestions?: EntitySuggestion[];
  selectedUnit?: EntityUnit | null;
  selectedTargetId?: string | null;
  hoveredTargetId?: string | null;
  tooltip?: EntityTooltipState | null;
  stack?: EntityClickStackState | null;
  turtle?: string;
}

interface DecorationOptions {
  hoveredTargetId: string | null;
  selectedTargetId: string | null;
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

interface HighlightSegment {
  span: MarkerSpan;
  from: number;
  to: number;
}

type EntityDiscoveryBaseState = Omit<EntityDiscoveryState, 'decorations'>;

const UNIT_ATTRIBUTE = 'data-entity-unit';
const MEMBER_ATTRIBUTE = 'data-entity-member';
const MARKER_ATTRIBUTE = 'data-entity-marker';
const TARGET_ATTRIBUTE = 'data-entity-target';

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

interface ResolvedTarget {
  unit: EntityUnit;
  role: 'root' | EntityUnitMemberRole;
  member?: EntityUnitMember;
  suggestion: EntitySuggestion;
}

function rootTargetId(unit: EntityUnit): string {
  return `${unit.id}:root`;
}

function memberTargetId(unit: EntityUnit, member: EntityUnitMember): string {
  return `${unit.id}:${member.role}:${member.index}`;
}

function markerSpanTargetId(span: MarkerSpan): string {
  return span.member
    ? memberTargetId(span.unit, span.member)
    : rootTargetId(span.unit);
}

function findTargetByKey(
  units: EntityUnit[],
  targetId: string,
): ResolvedTarget | null {
  for (const unit of units) {
    if (rootTargetId(unit) === targetId) {
      return { unit, role: 'root', suggestion: unit.root };
    }
    for (const member of unit.members) {
      if (memberTargetId(unit, member) === targetId) {
        return {
          unit,
          role: member.role,
          member,
          suggestion: member.suggestion,
        };
      }
    }
  }
  return null;
}

function targetToUnit(target: ResolvedTarget): EntityUnit {
  if (target.role === 'root' || !target.member) {
    return target.unit;
  }
  return {
    id: `${target.unit.id}-${target.member.role}-${target.member.index}`,
    root: target.member.suggestion,
    rootIndex: target.member.index,
    members: [],
    relations: target.member.suggestion.relations ?? [],
  };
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

export type AcceptEntityUnitResult =
  | { ok: true }
  | {
      ok: false;
      reason: 'no-decision' | 'no-uris' | 'overlap' | 'cannot-wrap';
    };

interface EntityMentionRange {
  node: PNode;
  from: number;
  to: number;
  textFrom: number;
  textTo: number;
}

interface AcceptableEntitySpan {
  suggestion: EntitySuggestion;
  uri: string;
  textFrom: number;
  textTo: number;
}

function getTextInterval(
  positions: (number | null)[],
  from: number,
  to: number,
): { textFrom: number; textTo: number } | null {
  let textFrom = -1;
  let textTo = -1;
  for (let index = 0; index < positions.length; index++) {
    const position = positions[index];
    if (position == null || position < from || position >= to) {
      continue;
    }
    if (textFrom === -1) {
      textFrom = index;
    }
    textTo = index + 1;
  }
  return textFrom === -1 ? null : { textFrom, textTo };
}

function getEntityMentionRanges(
  doc: PNode,
  positions: (number | null)[],
): EntityMentionRange[] {
  const ranges: EntityMentionRange[] = [];
  doc.descendants((node, pos) => {
    if (node.type.name !== 'entityMention') {
      return;
    }
    const to = pos + node.nodeSize;
    const interval = getTextInterval(positions, pos, to);
    if (interval) {
      ranges.push({ node, from: pos, to, ...interval });
    }
  });
  return ranges;
}

function intervalKey(textFrom: number, textTo: number): string {
  return `${textFrom}\u0000${textTo}`;
}

function filterAcceptedSuggestions(
  doc: PNode,
  suggestions: EntitySuggestion[],
): EntitySuggestion[] {
  if (!suggestions.length) {
    return suggestions;
  }
  const { text, positions } = extractPlainText(doc);
  const acceptedIntervals = new Set<string>();
  for (const mention of getEntityMentionRanges(doc, positions)) {
    acceptedIntervals.add(intervalKey(mention.textFrom, mention.textTo));
  }
  if (!acceptedIntervals.size) {
    return suggestions;
  }
  return suggestions.filter((suggestion) => {
    const span = resolveSuggestionSpan(suggestion, text.length, positions);
    if (!span) {
      return true;
    }
    const interval = getTextInterval(positions, span.from, span.to);
    if (!interval) {
      return true;
    }
    return !acceptedIntervals.has(
      intervalKey(interval.textFrom, interval.textTo),
    );
  });
}

function rangesCross(
  aFrom: number,
  aTo: number,
  bFrom: number,
  bTo: number,
): boolean {
  if (aFrom >= bTo || bFrom >= aTo) {
    return false;
  }
  const aContainsB = aFrom <= bFrom && aTo >= bTo;
  const bContainsA = bFrom <= aFrom && bTo >= aTo;
  return !aContainsB && !bContainsA;
}

function suggestionKey(suggestion: EntitySuggestion): string {
  if (suggestion.id != null) {
    return `id:${suggestion.id}`;
  }
  return `${suggestion.type}:${suggestion.start}:${suggestion.end}:${suggestion.entityText}`;
}

/**
 * Accepts an entity unit by wrapping each resolved occurrence in an editable
 * entity mention node.
 *
 * A unit can contain nested spans (for example a mandataris containing its
 * persoon). Nested mentions are allowed because their RDFa subjects are
 * explicit. Crossing spans cannot be represented by wrapper nodes, so the
 * whole acceptance is rejected before the transaction is dispatched.
 *
 * Duplicate occurrences are intentional: each occurrence owns its own node and
 * triple. Only an identical node around the exact same range is skipped.
 */
function normaliseEntityText(value: string): string {
  return value.trim().toLowerCase().replace(/\s+/g, ' ');
}

function suggestionMatchesEntity(
  suggestion: EntitySuggestion,
  current: EntitySuggestion,
): boolean {
  return (
    suggestion.type === current.type &&
    normaliseEntityText(suggestion.entityText) ===
      normaliseEntityText(current.entityText)
  );
}

function unitWithOfficialUris(
  unit: EntityUnit,
  source: EntityUnit,
): EntityUnit | null {
  const rootUri = source.root.officialUri?.trim();
  if (!rootUri) {
    return null;
  }
  const members: EntityUnitMember[] = [];
  for (const member of unit.members) {
    const sourceMember =
      source.members.find(
        (candidate) =>
          candidate.role === member.role &&
          candidate.suggestion.type === member.suggestion.type &&
          normaliseEntityText(candidate.suggestion.entityText) ===
            normaliseEntityText(member.suggestion.entityText),
      ) ??
      source.members.find(
        (candidate) =>
          candidate.role === member.role &&
          candidate.suggestion.type === member.suggestion.type,
      );
    const uri = sourceMember?.suggestion.officialUri?.trim();
    if (!uri) {
      return null;
    }
    members.push({
      ...member,
      suggestion: { ...member.suggestion, officialUri: uri },
    });
  }
  return {
    ...unit,
    root: { ...unit.root, officialUri: rootUri },
    members,
  };
}

function acceptEntityUnits(
  controller: SayController,
  units: EntityUnit[],
  decisionUri: string | undefined,
): AcceptEntityUnitResult {
  if (!decisionUri) {
    return { ok: false, reason: 'no-decision' };
  }

  const entities = units.flatMap((unit) =>
    [unit.root, ...unit.members.map(({ suggestion }) => suggestion)].map(
      (suggestion) => ({
        suggestion,
        uri: suggestion.officialUri?.trim() ?? '',
      }),
    ),
  );

  if (!entities.length || entities.some(({ uri }) => !uri)) {
    return { ok: false, reason: 'no-uris' };
  }

  const doc = controller.mainEditorState.doc;
  const { text, positions } = extractPlainText(doc);
  const seen = new Set<string>();
  const spans: AcceptableEntitySpan[] = [];

  for (const { suggestion, uri } of entities) {
    const span = resolveSuggestionSpan(suggestion, text.length, positions);
    if (!span) {
      continue;
    }
    const interval = getTextInterval(positions, span.from, span.to);
    if (!interval) {
      continue;
    }
    const key = `${uri}:${interval.textFrom}:${interval.textTo}`;
    if (seen.has(key)) {
      continue;
    }
    seen.add(key);
    spans.push({ suggestion, uri, ...interval });
  }

  if (!spans.length) {
    return { ok: false, reason: 'no-uris' };
  }

  const existingMentions = getEntityMentionRanges(doc, positions);
  const spansToWrap: AcceptableEntitySpan[] = [];

  for (const span of spans) {
    let alreadyWrapped = false;
    for (const existing of existingMentions) {
      if (
        getEntityMentionEntityUri(existing.node) === span.uri &&
        getEntityMentionDecisionUri(existing.node) === decisionUri &&
        existing.textFrom === span.textFrom &&
        existing.textTo === span.textTo
      ) {
        alreadyWrapped = true;
        break;
      }
      if (
        rangesCross(
          span.textFrom,
          span.textTo,
          existing.textFrom,
          existing.textTo,
        )
      ) {
        return { ok: false, reason: 'overlap' };
      }
    }
    if (!alreadyWrapped) {
      spansToWrap.push(span);
    }
  }

  for (const first of spansToWrap) {
    for (const second of spansToWrap) {
      if (first === second) {
        continue;
      }
      if (
        rangesCross(
          first.textFrom,
          first.textTo,
          second.textFrom,
          second.textTo,
        )
      ) {
        return { ok: false, reason: 'overlap' };
      }
    }
  }

  spansToWrap.sort((a, b) => b.textTo - b.textFrom - (a.textTo - a.textFrom));
  const entityMentionType = controller.schema.nodes.entityMention;
  if (!entityMentionType) {
    return { ok: false, reason: 'cannot-wrap' };
  }
  const tr = controller.mainEditorState.tr;

  for (const span of spansToWrap) {
    const current = extractPlainText(tr.doc);
    const resolved = resolveSuggestionSpan(
      span.suggestion,
      current.text.length,
      current.positions,
    );
    if (!resolved) {
      continue;
    }
    let from = resolved.from;
    let to = resolved.to;
    const currentMentions = getEntityMentionRanges(tr.doc, current.positions);
    for (const existing of currentMentions) {
      const containsExisting =
        span.textFrom <= existing.textFrom && span.textTo >= existing.textTo;
      const sameRange =
        span.textFrom === existing.textFrom && span.textTo === existing.textTo;
      if (containsExisting && !sameRange) {
        from = Math.min(from, existing.from);
        to = Math.max(to, existing.to);
      }
    }
    const $from = tr.doc.resolve(from);
    const $to = tr.doc.resolve(to);
    if (!$from.sameParent($to)) {
      return { ok: false, reason: 'cannot-wrap' };
    }
    const content = tr.doc.slice(from, to).content;
    if (!content.size) {
      continue;
    }
    const node = entityMentionType.create(
      createEntityMentionAttrs({
        entityUri: span.uri,
        entityType: span.suggestion.type,
        decisionUri,
      }),
      content,
    );
    tr.replaceWith(from, to, node);
  }

  const pluginState = entityDiscoveryPluginKey.getState(
    controller.mainEditorState,
  );
  const acceptedSuggestionKeys = new Set(
    units
      .flatMap((unit) => [
        unit.root,
        ...unit.members.map(({ suggestion }) => suggestion),
      ])
      .map(suggestionKey),
  );
  const remainingSuggestions = (pluginState?.suggestions ?? []).filter(
    (suggestion) => !acceptedSuggestionKeys.has(suggestionKey(suggestion)),
  );
  tr.setMeta(entityDiscoveryPluginKey, {
    suggestions: remainingSuggestions,
    turtle: pluginState?.turtle ?? '',
  } satisfies EntityDiscoveryMeta);

  controller.mainEditorView.dispatch(tr);
  return { ok: true };
}

export function acceptEntityUnit(
  controller: SayController,
  unit: EntityUnit,
  decisionUri: string | undefined,
): AcceptEntityUnitResult {
  return acceptEntityUnits(controller, [unit], decisionUri);
}

export function acceptEntityEverywhere(
  controller: SayController,
  unit: EntityUnit,
  decisionUri: string | undefined,
): AcceptEntityUnitResult {
  const pluginState = entityDiscoveryPluginKey.getState(
    controller.mainEditorState,
  );
  const units: EntityUnit[] = [];
  const coveredSuggestionKeys = new Set<string>();
  const addUnit = (candidate: EntityUnit | null) => {
    if (!candidate) {
      return;
    }
    units.push(candidate);
    for (const suggestion of [
      candidate.root,
      ...candidate.members.map(({ suggestion }) => suggestion),
    ]) {
      coveredSuggestionKeys.add(suggestionKey(suggestion));
    }
  };

  for (const candidate of pluginState?.units ?? []) {
    if (!suggestionMatchesEntity(candidate.root, unit.root)) {
      continue;
    }
    addUnit(unitWithOfficialUris(candidate, unit));
  }

  const rootUri = unit.root.officialUri?.trim();
  if (rootUri) {
    for (const suggestion of pluginState?.suggestions ?? []) {
      if (
        !suggestionMatchesEntity(suggestion, unit.root) ||
        coveredSuggestionKeys.has(suggestionKey(suggestion))
      ) {
        continue;
      }
      addUnit({
        id: `everywhere-${suggestionKey(suggestion)}`,
        root: { ...suggestion, officialUri: rootUri },
        rootIndex: -1,
        members: [],
        relations: suggestion.relations ?? [],
      });
    }
  }

  if (!coveredSuggestionKeys.has(suggestionKey(unit.root))) {
    addUnit(unit);
  }
  const targetUnits = units.length ? units : [unit];
  return acceptEntityUnits(controller, targetUnits, decisionUri);
}

export function rejectEntityUnit(
  controller: SayController,
  unit: EntityUnit,
): void {
  const pluginState = entityDiscoveryPluginKey.getState(
    controller.mainEditorState,
  );
  if (!pluginState) {
    return;
  }
  const rejectedSuggestionKeys = new Set(
    [unit.root, ...unit.members.map(({ suggestion }) => suggestion)].map(
      suggestionKey,
    ),
  );
  const remainingSuggestions = pluginState.suggestions.filter(
    (suggestion) => !rejectedSuggestionKeys.has(suggestionKey(suggestion)),
  );
  setEntitySuggestions(controller, remainingSuggestions, pluginState.turtle);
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

  const markerSpans: MarkerSpan[] = [];
  for (const resolved of resolvedUnits) {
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
  for (const segment of buildHighlightSegments(markerSpans)) {
    const { span } = segment;
    const { unit } = span;
    const targetId = markerSpanTargetId(span);
    const isActive =
      targetId === options.hoveredTargetId ||
      targetId === options.selectedTargetId;
    const isDimmed =
      options.dimOthers &&
      options.hoveredTargetId != null &&
      targetId !== options.hoveredTargetId;
    const classes = ['say-entity-suggestion'];
    if (span.member) {
      classes.push('say-entity-member', `say-entity-member--${span.role}`);
    }
    if (isActive) {
      classes.push('say-entity-suggestion--active');
      if (span.member) {
        classes.push('say-entity-member--active');
      }
    }
    if (isDimmed) {
      classes.push('say-entity-suggestion--dimmed');
      if (span.member) {
        classes.push('say-entity-member--dimmed');
      }
    }
    const attributes: Record<string, string> = {
      nodeName: 'span',
      class: classes.join(' '),
      [UNIT_ATTRIBUTE]: unit.id,
      [TARGET_ATTRIBUTE]: targetId,
      'data-entity-type': span.type,
      style: colorStyle(span.color),
    };
    if (span.member) {
      attributes[MEMBER_ATTRIBUTE] = span.role;
    } else {
      attributes['data-entity-type-label'] = span.label;
    }
    decorations.push(Decoration.inline(segment.from, segment.to, attributes));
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

function compareInnermostSpans(a: MarkerSpan, b: MarkerSpan): number {
  const aLength = a.to - a.from;
  const bLength = b.to - b.from;
  if (aLength !== bLength) {
    return aLength - bLength;
  }
  const aIsRoot = a.role === 'root' ? 1 : 0;
  const bIsRoot = b.role === 'root' ? 1 : 0;
  if (aIsRoot !== bIsRoot) {
    return aIsRoot - bIsRoot;
  }
  if (a.unit.id !== b.unit.id) {
    return a.unit.id.localeCompare(b.unit.id);
  }
  if (a.role !== b.role) {
    return a.role.localeCompare(b.role);
  }
  return (a.member?.index ?? -1) - (b.member?.index ?? -1);
}

function buildHighlightSegments(spans: MarkerSpan[]): HighlightSegment[] {
  const boundaries = [
    ...new Set(spans.flatMap(({ from, to }) => [from, to])),
  ].sort((a, b) => a - b);
  const segments: HighlightSegment[] = [];
  for (let index = 0; index < boundaries.length - 1; index++) {
    const from = boundaries[index];
    const to = boundaries[index + 1];
    if (from == null || to == null || from >= to) {
      continue;
    }
    let selected: MarkerSpan | null = null;
    for (const span of spans) {
      if (span.from <= from && span.to >= to) {
        if (!selected || compareInnermostSpans(span, selected) < 0) {
          selected = span;
        }
      }
    }
    if (!selected) {
      continue;
    }
    const previous = segments[segments.length - 1];
    if (previous && previous.span === selected && previous.to === from) {
      previous.to = to;
    } else {
      segments.push({ span: selected, from, to });
    }
  }
  return segments;
}

function markerKey(span: MarkerSpan, kind: 'start' | 'end'): string {
  return `entity-marker-${kind}-${markerSpanTargetId(span)}`;
}

function createMarkerElement(
  view: EditorView,
  marker: MarkerSpan,
  kind: 'start' | 'end',
): HTMLElement {
  const targetId = markerSpanTargetId(marker);
  const element = document.createElement('span');
  element.className = `say-entity-marker say-entity-marker--${kind}`;
  element.setAttribute('contenteditable', 'false');
  element.setAttribute(UNIT_ATTRIBUTE, marker.unit.id);
  element.setAttribute(TARGET_ATTRIBUTE, targetId);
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
    element.textContent = `◂ ${marker.label.charAt(0)}`;
    element.setAttribute('aria-label', marker.label);
  }
  element.addEventListener('mousedown', (event) => {
    event.preventDefault();
    event.stopPropagation();
  });
  element.addEventListener('click', (event) => {
    event.preventDefault();
    event.stopPropagation();
    selectTargetKey(view, targetId);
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
      hoveredTargetId: state.hoveredTargetId,
      selectedTargetId: state.selectedTargetId,
      dimOthers: state.stack != null && state.hoveredTargetId != null,
    }),
  };
}

function selectTargetKey(view: EditorView, targetId: string) {
  const state = entityDiscoveryPluginKey.getState(view.state);
  if (!state) {
    return;
  }
  const target = findTargetByKey(state.units, targetId);
  if (!target) {
    return;
  }
  view.dispatch(
    view.state.tr.setMeta(entityDiscoveryPluginKey, {
      selectedUnit: targetToUnit(target),
      selectedTargetId: targetId,
      stack: null,
      hoveredTargetId: null,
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

function findTargetId(target: EventTarget | null): string | null {
  const element = closestElement(target)?.closest<HTMLElement>(
    `[${TARGET_ATTRIBUTE}]`,
  );
  return element?.dataset.entityTarget ?? null;
}

function updateHover(
  view: EditorView,
  targetId: string | null,
  event?: MouseEvent,
) {
  const state = entityDiscoveryPluginKey.getState(view.state);
  if (!state || state.hoveredTargetId === targetId) {
    return;
  }
  if (!targetId) {
    view.dispatch(
      view.state.tr.setMeta(entityDiscoveryPluginKey, {
        hoveredTargetId: null,
        tooltip: null,
      } satisfies EntityDiscoveryMeta),
    );
    return;
  }
  if (!findTargetByKey(state.units, targetId)) {
    return;
  }
  view.dispatch(
    view.state.tr.setMeta(entityDiscoveryPluginKey, {
      hoveredTargetId: targetId,
      tooltip: {
        targetId,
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
          selectedTargetId: null,
          hoveredTargetId: null,
          tooltip: null,
          stack: null,
          turtle: '',
        };
      },
      apply(
        tr: Transaction,
        value: EntityDiscoveryState,
        oldState: EditorState,
        newState: EditorState,
      ): EntityDiscoveryState {
        const meta = tr.getMeta(entityDiscoveryPluginKey) as
          | EntityDiscoveryMeta
          | undefined;
        if (meta && 'suggestions' in meta && meta.suggestions) {
          const suggestions = filterAcceptedSuggestions(
            newState.doc,
            meta.suggestions,
          );
          return applyDecorations(
            newState.doc,
            {
              suggestions,
              units: buildEntityUnits(suggestions),
              selectedUnit: null,
              selectedTargetId: null,
              hoveredTargetId: null,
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
            selectedTargetId: value.selectedTargetId,
            hoveredTargetId: value.hoveredTargetId,
            tooltip: value.tooltip,
            stack: value.stack,
            turtle: value.turtle,
          };
          let changed = false;
          if ('selectedUnit' in meta || 'selectedTargetId' in meta) {
            if ('selectedUnit' in meta) {
              next.selectedUnit = meta.selectedUnit ?? null;
            }
            if ('selectedTargetId' in meta) {
              next.selectedTargetId = meta.selectedTargetId ?? null;
            } else {
              next.selectedTargetId = next.selectedUnit
                ? rootTargetId(next.selectedUnit)
                : null;
            }
            if (next.selectedUnit || next.selectedTargetId) {
              next.stack = null;
              next.hoveredTargetId = null;
              next.tooltip = null;
            }
            changed = true;
          }
          if ('hoveredTargetId' in meta) {
            next.hoveredTargetId = meta.hoveredTargetId ?? null;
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
          // Suggestions are anchored to plain-text offsets. Wrapping a mention
          // or changing its URI leaves the text untouched, so the suggestions
          // are still valid and only their decorations need repositioning.
          if (
            extractPlainText(oldState.doc).text ===
            extractPlainText(newState.doc).text
          ) {
            const suggestions = filterAcceptedSuggestions(
              newState.doc,
              value.suggestions,
            );
            if (suggestions.length === value.suggestions.length) {
              return applyDecorations(newState.doc, value, labels);
            }
            return applyDecorations(
              newState.doc,
              {
                ...value,
                suggestions,
                units: buildEntityUnits(suggestions),
                selectedUnit: null,
                selectedTargetId: null,
                hoveredTargetId: null,
                tooltip: null,
                stack: null,
              },
              labels,
            );
          }
          // A text edit invalidates the offsets from the extraction service.
          return {
            suggestions: [],
            units: [],
            decorations: DecorationSet.empty,
            selectedUnit: null,
            selectedTargetId: null,
            hoveredTargetId: null,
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
          const targetId = findTargetId(event.target);
          if (!targetId) {
            return false;
          }
          selectTargetKey(view, targetId);
          return false;
        },
        mouseover(view, event) {
          const targetId = findTargetId(event.target);
          updateHover(view, targetId, event);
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
  const target = findTargetByKey(
    pluginState.units,
    pluginState.tooltip.targetId,
  );
  if (!target) {
    return null;
  }
  return {
    unit: target.unit,
    suggestion: target.suggestion,
    x: pluginState.tooltip.x,
    y: pluginState.tooltip.y,
  };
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
        selectedTargetId: unit ? rootTargetId(unit) : null,
      } satisfies EntityDiscoveryMeta),
    { view: controller.mainEditorView },
  );
}

export function setHoveredEntityUnit(
  controller: SayController,
  unitId: string | null,
) {
  const units = getEntityUnits(controller.mainEditorState);
  const unit = unitId ? units.find(({ id }) => id === unitId) : null;
  controller.withTransaction(
    (tr) =>
      tr.setMeta(entityDiscoveryPluginKey, {
        hoveredTargetId: unit ? rootTargetId(unit) : null,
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
        hoveredTargetId: null,
        tooltip: null,
      } satisfies EntityDiscoveryMeta),
    { view: controller.mainEditorView },
  );
}
