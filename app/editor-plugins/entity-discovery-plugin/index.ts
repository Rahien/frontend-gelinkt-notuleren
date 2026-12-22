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
  normaliseEntityText,
  type EntitySuggestion,
  type EntityUnit,
  type EntityUnitMember,
  type EntityUnitMemberRole,
} from 'frontend-gelinkt-notuleren/utils/entity-units';
import {
  createEntityMentionAttrs,
  getEntityMentionDecisionUri,
  getEntityMentionEntityType,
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
  suggestion: EntitySuggestion;
  x: number;
  y: number;
}

interface EntityTooltipState {
  targetId: string;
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
}

interface EntityDiscoveryMeta {
  suggestions?: EntitySuggestion[];
  selectedUnit?: EntityUnit | null;
  selectedTargetId?: string | null;
  hoveredTargetId?: string | null;
  tooltip?: EntityTooltipState | null;
}

interface DecorationOptions {
  hoveredTargetId: string | null;
  selectedTargetId: string | null;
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

interface UnitEntity {
  suggestion: EntitySuggestion;
  uri: string;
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

interface AcceptedMention {
  uri: string;
  type?: string;
  entityText: string;
  textFrom: number;
  textTo: number;
}

function isSuggestionAlreadyAccepted(
  suggestion: EntitySuggestion,
  textLength: number,
  positions: (number | null)[],
  acceptedMentions: AcceptedMention[],
): boolean {
  const span = resolveSuggestionSpan(suggestion, textLength, positions);
  if (!span) {
    return false;
  }
  const interval = getTextInterval(positions, span.from, span.to);
  if (!interval) {
    return false;
  }
  const officialUri = suggestion.officialUri?.trim();
  return acceptedMentions.some((mention) => {
    if (
      mention.textFrom !== interval.textFrom ||
      mention.textTo !== interval.textTo
    ) {
      return false;
    }
    if (officialUri) {
      return mention.uri === officialUri;
    }
    // NER suggestions carry a proposed URI, not the resolved official URI
    // stored on accepted mentions, so fall back to type and mention text.
    // Mentions accepted before rdf:type was stored have no type to compare.
    const typeMatches = !mention.type || mention.type === suggestion.type;
    return (
      typeMatches &&
      normaliseEntityText(mention.entityText) ===
        normaliseEntityText(suggestion.entityText)
    );
  });
}

function filterAcceptedSuggestions(
  doc: PNode,
  suggestions: EntitySuggestion[],
): EntitySuggestion[] {
  if (!suggestions.length) {
    return suggestions;
  }
  const { text, positions } = extractPlainText(doc);
  const acceptedMentions: AcceptedMention[] = [];
  for (const mention of getEntityMentionRanges(doc, positions)) {
    const uri = getEntityMentionEntityUri(mention.node)?.trim();
    if (uri) {
      acceptedMentions.push({
        uri,
        type: getEntityMentionEntityType(mention.node),
        entityText: mention.node.textContent,
        textFrom: mention.textFrom,
        textTo: mention.textTo,
      });
    }
  }
  if (!acceptedMentions.length) {
    return suggestions;
  }
  return suggestions.filter(
    (suggestion) =>
      !isSuggestionAlreadyAccepted(
        suggestion,
        text.length,
        positions,
        acceptedMentions,
      ),
  );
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

function unitSuggestions(unit: EntityUnit): EntitySuggestion[] {
  return [unit.root, ...unit.members.map(({ suggestion }) => suggestion)];
}

/**
 * Accepts entity units by wrapping each resolved occurrence in an editable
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
function collectUnitEntities(units: EntityUnit[]): UnitEntity[] {
  return units.flatMap((unit) =>
    unitSuggestions(unit).map((suggestion) => ({
      suggestion,
      uri: suggestion.officialUri?.trim() ?? '',
    })),
  );
}

function collectAcceptableSpans(
  entities: UnitEntity[],
  textLength: number,
  positions: (number | null)[],
): AcceptableEntitySpan[] {
  const seen = new Set<string>();
  const spans: AcceptableEntitySpan[] = [];
  for (const { suggestion, uri } of entities) {
    const span = resolveSuggestionSpan(suggestion, textLength, positions);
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
  return spans;
}

function isAlreadyWrapped(
  existing: EntityMentionRange,
  span: AcceptableEntitySpan,
  decisionUri: string,
): boolean {
  return (
    getEntityMentionEntityUri(existing.node) === span.uri &&
    getEntityMentionDecisionUri(existing.node) === decisionUri &&
    existing.textFrom === span.textFrom &&
    existing.textTo === span.textTo
  );
}

function selectSpansToWrap(
  spans: AcceptableEntitySpan[],
  existingMentions: EntityMentionRange[],
  decisionUri: string,
): AcceptableEntitySpan[] | null {
  const spansToWrap: AcceptableEntitySpan[] = [];
  for (const span of spans) {
    let alreadyWrapped = false;
    for (const existing of existingMentions) {
      if (isAlreadyWrapped(existing, span, decisionUri)) {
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
        return null;
      }
    }
    if (!alreadyWrapped) {
      spansToWrap.push(span);
    }
  }
  return spansToWrap;
}

function hasCrossingSpans(spans: AcceptableEntitySpan[]): boolean {
  for (let firstIndex = 0; firstIndex < spans.length; firstIndex++) {
    const first = spans[firstIndex];
    if (!first) {
      continue;
    }
    for (
      let secondIndex = firstIndex + 1;
      secondIndex < spans.length;
      secondIndex++
    ) {
      const second = spans[secondIndex];
      if (
        second &&
        rangesCross(
          first.textFrom,
          first.textTo,
          second.textFrom,
          second.textTo,
        )
      ) {
        return true;
      }
    }
  }
  return false;
}

function expandToContainedMentions(
  doc: PNode,
  positions: (number | null)[],
  span: AcceptableEntitySpan,
  resolved: DocSpan,
): DocSpan {
  let from = resolved.from;
  let to = resolved.to;
  for (const existing of getEntityMentionRanges(doc, positions)) {
    const containsExisting =
      span.textFrom <= existing.textFrom && span.textTo >= existing.textTo;
    const sameRange =
      span.textFrom === existing.textFrom && span.textTo === existing.textTo;
    if (containsExisting && !sameRange) {
      from = Math.min(from, existing.from);
      to = Math.max(to, existing.to);
    }
  }
  return { from, to };
}

function wrapSpanInMention(
  tr: Transaction,
  entityMentionType: PNode['type'],
  span: AcceptableEntitySpan,
  decisionUri: string,
): AcceptEntityUnitResult | null {
  const current = extractPlainText(tr.doc);
  const resolved = resolveSuggestionSpan(
    span.suggestion,
    current.text.length,
    current.positions,
  );
  if (!resolved) {
    return null;
  }
  const { from, to } = expandToContainedMentions(
    tr.doc,
    current.positions,
    span,
    resolved,
  );
  const $from = tr.doc.resolve(from);
  const $to = tr.doc.resolve(to);
  if (!$from.sameParent($to)) {
    return { ok: false, reason: 'cannot-wrap' };
  }
  const content = tr.doc.slice(from, to).content;
  if (!content.size) {
    return null;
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
  return null;
}

function wrapSpansInMentions(
  tr: Transaction,
  entityMentionType: PNode['type'],
  spans: AcceptableEntitySpan[],
  decisionUri: string,
): AcceptEntityUnitResult {
  for (const span of spans) {
    const failure = wrapSpanInMention(tr, entityMentionType, span, decisionUri);
    if (failure) {
      return failure;
    }
  }
  return { ok: true };
}

function removeSuggestionsByKey(
  suggestions: EntitySuggestion[],
  keys: Set<string>,
): EntitySuggestion[] {
  return suggestions.filter(
    (suggestion) => !keys.has(suggestionKey(suggestion)),
  );
}

function acceptEntityUnits(
  controller: SayController,
  units: EntityUnit[],
  decisionUri: string | undefined,
): AcceptEntityUnitResult {
  if (!decisionUri) {
    return { ok: false, reason: 'no-decision' };
  }

  const entities = collectUnitEntities(units);
  if (!entities.length || entities.some(({ uri }) => !uri)) {
    return { ok: false, reason: 'no-uris' };
  }

  const doc = controller.mainEditorState.doc;
  const { text, positions } = extractPlainText(doc);
  const spans = collectAcceptableSpans(entities, text.length, positions);
  if (!spans.length) {
    return { ok: false, reason: 'no-uris' };
  }

  const existingMentions = getEntityMentionRanges(doc, positions);
  const spansToWrap = selectSpansToWrap(spans, existingMentions, decisionUri);
  if (!spansToWrap || hasCrossingSpans(spansToWrap)) {
    return { ok: false, reason: 'overlap' };
  }

  const entityMentionType = controller.schema.nodes.entityMention;
  if (!entityMentionType) {
    return { ok: false, reason: 'cannot-wrap' };
  }

  spansToWrap.sort((a, b) => b.textTo - b.textFrom - (a.textTo - a.textFrom));
  const tr = controller.mainEditorState.tr;
  const result = wrapSpansInMentions(
    tr,
    entityMentionType,
    spansToWrap,
    decisionUri,
  );
  if (!result.ok) {
    return result;
  }

  const pluginState = entityDiscoveryPluginKey.getState(
    controller.mainEditorState,
  );
  const acceptedSuggestionKeys = new Set(
    units.flatMap(unitSuggestions).map(suggestionKey),
  );
  tr.setMeta(entityDiscoveryPluginKey, {
    suggestions: removeSuggestionsByKey(
      pluginState?.suggestions ?? [],
      acceptedSuggestionKeys,
    ),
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
    for (const suggestion of unitSuggestions(candidate)) {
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
    unitSuggestions(unit).map(suggestionKey),
  );
  setEntitySuggestions(
    controller,
    removeSuggestionsByKey(pluginState.suggestions, rejectedSuggestionKeys),
  );
}

function collectEntityTypes(units: EntityUnit[]): string[] {
  return [
    ...new Set(
      units.flatMap((unit) => unitSuggestions(unit).map(({ type }) => type)),
    ),
  ].sort();
}

function resolveUnits(
  units: EntityUnit[],
  textLength: number,
  positions: (number | null)[],
  labels: EntityDiscoveryLabels,
  types: string[],
): ResolvedUnit[] {
  const resolvedUnits: ResolvedUnit[] = [];
  for (const unit of units) {
    const rootSpan = resolveSuggestionSpan(unit.root, textLength, positions);
    if (!rootSpan) {
      continue;
    }
    const members: ResolvedMember[] = [];
    for (const member of unit.members) {
      const span = resolveSuggestionSpan(
        member.suggestion,
        textLength,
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
      label: suggestionTypeLabel(unit.root, labels),
      color: getEntityTypeColor(unit.root.type, types),
    });
  }
  return resolvedUnits;
}

function buildMarkerSpans(resolvedUnits: ResolvedUnit[]): MarkerSpan[] {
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
  return markerSpans;
}

function buildMarkerEvents(markerSpans: MarkerSpan[]): MarkerEvent[] {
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
  return markerEvents;
}

function createHighlightDecoration(
  segment: HighlightSegment,
  options: DecorationOptions,
): Decoration {
  const { span } = segment;
  const targetId = markerSpanTargetId(span);
  const isActive =
    targetId === options.hoveredTargetId ||
    targetId === options.selectedTargetId;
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
  const attributes: Record<string, string> = {
    nodeName: 'span',
    class: classes.join(' '),
    [UNIT_ATTRIBUTE]: span.unit.id,
    [TARGET_ATTRIBUTE]: targetId,
    'data-entity-type': span.type,
    style: colorStyle(span.color),
  };
  if (span.member) {
    attributes[MEMBER_ATTRIBUTE] = span.role;
  } else {
    attributes['data-entity-type-label'] = span.label;
  }
  return Decoration.inline(segment.from, segment.to, attributes);
}

function createHighlightDecorations(
  markerSpans: MarkerSpan[],
  options: DecorationOptions,
): Decoration[] {
  return buildHighlightSegments(markerSpans).map((segment) =>
    createHighlightDecoration(segment, options),
  );
}

function createMarkerDecorations(markerEvents: MarkerEvent[]): Decoration[] {
  return markerEvents.map((event) =>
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

function createDecorations(
  doc: PNode,
  units: EntityUnit[],
  labels: EntityDiscoveryLabels,
  options: DecorationOptions,
): DecorationSet {
  const { text, positions } = extractPlainText(doc);
  const types = collectEntityTypes(units);
  const resolvedUnits = resolveUnits(
    units,
    text.length,
    positions,
    labels,
    types,
  );
  const markerSpans = buildMarkerSpans(resolvedUnits);
  const markerEvents = buildMarkerEvents(markerSpans);
  const decorations = [
    ...createHighlightDecorations(markerSpans, options),
    ...createMarkerDecorations(markerEvents),
  ];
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

function emptyEntityDiscoveryState(): EntityDiscoveryState {
  return {
    suggestions: [],
    units: [],
    decorations: DecorationSet.empty,
    selectedUnit: null,
    selectedTargetId: null,
    hoveredTargetId: null,
    tooltip: null,
  };
}

function baseStateOf(state: EntityDiscoveryState): EntityDiscoveryBaseState {
  return {
    suggestions: state.suggestions,
    units: state.units,
    selectedUnit: state.selectedUnit,
    selectedTargetId: state.selectedTargetId,
    hoveredTargetId: state.hoveredTargetId,
    tooltip: state.tooltip,
  };
}

function stateWithSuggestions(
  doc: PNode,
  suggestions: EntitySuggestion[],
  labels: EntityDiscoveryLabels,
): EntityDiscoveryState {
  return applyDecorations(
    doc,
    {
      suggestions,
      units: buildEntityUnits(suggestions),
      selectedUnit: null,
      selectedTargetId: null,
      hoveredTargetId: null,
      tooltip: null,
    },
    labels,
  );
}

function applyMetaToState(
  value: EntityDiscoveryState,
  meta: EntityDiscoveryMeta,
): EntityDiscoveryBaseState | null {
  const next = baseStateOf(value);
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
  return changed ? next : null;
}

export function entityDiscoveryPlugin(
  labels: EntityDiscoveryLabels,
): ProsePlugin<EntityDiscoveryState> {
  return new ProsePlugin<EntityDiscoveryState>({
    key: entityDiscoveryPluginKey,
    state: {
      init(): EntityDiscoveryState {
        return emptyEntityDiscoveryState();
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
          return stateWithSuggestions(newState.doc, suggestions, labels);
        }
        if (meta) {
          const next = applyMetaToState(value, meta);
          if (next) {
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
            return stateWithSuggestions(newState.doc, suggestions, labels);
          }
          // A text edit invalidates the offsets from the extraction service.
          return emptyEntityDiscoveryState();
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

export function getEntitySuggestions(state: EditorState): EntitySuggestion[] {
  return (
    entityDiscoveryPluginKey.getState(state)?.suggestions ?? NO_SUGGESTIONS
  );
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
    suggestion: target.suggestion,
    x: pluginState.tooltip.x,
    y: pluginState.tooltip.y,
  };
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
