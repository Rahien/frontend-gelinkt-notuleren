export interface EntityRelationTarget {
  entityId?: string | null;
  uri?: string | null;
  start?: number | null;
  end?: number | null;
  entityText?: string | null;
}

export interface EntityRelation {
  predicate: string;
  object: EntityRelationTarget;
}

export interface EntitySuggestion {
  id?: string;
  uri?: string;
  officialUri?: string;
  start: number;
  end: number;
  type: string;
  typeLabel?: string;
  entityText: string;
  relations?: EntityRelation[];
}

export type EntityUnitMemberRole = 'mandaat' | 'persoon';

export interface EntityUnitMember {
  suggestion: EntitySuggestion;
  index: number;
  role: EntityUnitMemberRole;
  predicate: string;
}

export interface EntityUnit {
  id: string;
  root: EntitySuggestion;
  rootIndex: number;
  members: EntityUnitMember[];
  relations: EntityRelation[];
}

export interface EntityUnitSpan {
  start: number;
  end: number;
  suggestion: EntitySuggestion;
  role: 'root' | EntityUnitMemberRole;
  member?: EntityUnitMember;
}

export const MANDATARIS_TYPE =
  'http://data.vlaanderen.be/ns/mandaat#Mandataris';
export const MANDAAT_HOLDS = 'http://www.w3.org/ns/org#holds';
export const MANDAAT_PERSON =
  'http://data.vlaanderen.be/ns/mandaat#isBestuurlijkeAliasVan';

function memberRole(predicate: string): EntityUnitMemberRole | null {
  if (predicate === MANDAAT_HOLDS) {
    return 'mandaat';
  }
  if (predicate === MANDAAT_PERSON) {
    return 'persoon';
  }
  return null;
}

/**
 * Build the units shown to the user. Only a mandataris is special-cased: its
 * mandaat and persoon occurrences become members of one unit. Every other
 * suggestion stays an independent unit, even when it has relations.
 */
export function buildEntityUnits(
  suggestions: EntitySuggestion[],
): EntityUnit[] {
  const indexById = new Map<string, number>();
  suggestions.forEach((suggestion, index) => {
    if (suggestion.id && !indexById.has(suggestion.id)) {
      indexById.set(suggestion.id, index);
    }
  });

  const claimed = new Set<number>();
  const membersByRoot = new Map<number, EntityUnitMember[]>();

  suggestions.forEach((suggestion, rootIndex) => {
    if (suggestion.type !== MANDATARIS_TYPE) {
      return;
    }
    const members: EntityUnitMember[] = [];
    for (const relation of suggestion.relations ?? []) {
      const role = memberRole(relation.predicate);
      if (!role) {
        continue;
      }
      const targetId = relation.object.entityId;
      if (!targetId) {
        continue;
      }
      const memberIndex = indexById.get(targetId);
      const memberSuggestion =
        memberIndex == null ? undefined : suggestions[memberIndex];
      if (
        memberIndex == null ||
        !memberSuggestion ||
        memberIndex === rootIndex ||
        claimed.has(memberIndex) ||
        members.some((member) => member.index === memberIndex)
      ) {
        continue;
      }
      claimed.add(memberIndex);
      members.push({
        suggestion: memberSuggestion,
        index: memberIndex,
        role,
        predicate: relation.predicate,
      });
    }
    membersByRoot.set(rootIndex, members);
  });

  const units: EntityUnit[] = [];
  suggestions.forEach((suggestion, index) => {
    if (claimed.has(index)) {
      return;
    }
    units.push({
      id: `unit-${index}`,
      root: suggestion,
      rootIndex: index,
      members: membersByRoot.get(index) ?? [],
      relations: suggestion.relations ?? [],
    });
  });
  return units;
}

export function getUnitSpans(unit: EntityUnit): EntityUnitSpan[] {
  return [
    {
      start: unit.root.start,
      end: unit.root.end,
      suggestion: unit.root,
      role: 'root',
    },
    ...unit.members.map((member) => ({
      start: member.suggestion.start,
      end: member.suggestion.end,
      suggestion: member.suggestion,
      role: member.role,
      member,
    })),
  ];
}

/**
 * Find the units covering a text offset, innermost first. A unit matches when
 * its root span or one of its member spans covers the offset.
 */
export function findUnitsAtOffset(
  units: EntityUnit[],
  offset: number,
): EntityUnit[] {
  const matches: { unit: EntityUnit; length: number }[] = [];
  for (const unit of units) {
    const spans = getUnitSpans(unit).filter(
      (span) => offset >= span.start && offset < span.end,
    );
    if (!spans.length) {
      continue;
    }
    const length = Math.min(...spans.map((span) => span.end - span.start));
    matches.push({ unit, length });
  }
  return matches.sort((a, b) => a.length - b.length).map(({ unit }) => unit);
}
