import type IntlService from 'ember-intl/services/intl';

const TYPE_TRANSLATION_KEYS: Record<string, string> = {
  'http://xmlns.com/foaf/0.1/Person': 'entity-discovery.types.person',
  'http://data.vlaanderen.be/ns/mandaat#Mandataris':
    'entity-discovery.types.mandataris',
  'http://www.w3.org/ns/org#Organization':
    'entity-discovery.types.organisation',
};

export interface EntityTypeColor {
  background: string;
  backgroundSoft: string;
  backgroundHover: string;
  border: string;
  borderHover: string;
}

export function localName(type: string): string {
  return (
    type
      .replace(/[#/]+$/, '')
      .split(/[#/]/)
      .pop() || type
  );
}

export function getEntityTypeLabel(
  type: string,
  fallback?: string,
  intl?: IntlService,
): string {
  const translationKey = TYPE_TRANSLATION_KEYS[type];
  if (translationKey && intl) {
    return intl.t(translationKey);
  }
  return fallback || localName(type);
}

export function getEntityTypeColor(
  type: string,
  types: string[],
): EntityTypeColor {
  const sortedTypes = [...new Set(types)].sort();
  const index = sortedTypes.indexOf(type);
  const hue = (((index < 0 ? 0 : index) * 137.508 + 205) % 360).toFixed(1);
  return {
    background: `hsl(${hue}, 80%, 85%)`,
    backgroundSoft: `hsla(${hue}, 80%, 85%, 55%)`,
    backgroundHover: `hsl(${hue}, 80%, 75%)`,
    border: `hsl(${hue}, 70%, 45%)`,
    borderHover: `hsl(${hue}, 75%, 35%)`,
  };
}
