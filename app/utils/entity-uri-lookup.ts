import {
  executeQuery,
  sparqlEscapeString,
  sparqlEscapeUri,
} from 'frontend-gelinkt-notuleren/utils/sparql';
import {
  MANDATARIS_TYPE,
  normaliseEntityText,
} from 'frontend-gelinkt-notuleren/utils/entity-units';

export { MANDATARIS_TYPE };

export const CENTRALE_VINDPLAATS_SPARQL_ENDPOINT =
  'https://centrale-vindplaats.lblod.info/sparql';

export const PERSON_TYPE = 'http://xmlns.com/foaf/0.1/Person';

const FOAF_FIRST_NAME = 'http://xmlns.com/foaf/0.1/firstName';
const FOAF_FAMILY_NAME = 'http://xmlns.com/foaf/0.1/familyName';
const PERSOON_GEBRUIKTE_VOORNAAM =
  'http://data.vlaanderen.be/ns/persoon#gebruikteVoornaam';
const MANDAAT_TYPE = 'http://data.vlaanderen.be/ns/mandaat#Mandaat';

const PERSON_TYPES = [
  'http://xmlns.com/foaf/0.1/Person',
  'http://www.w3.org/ns/person#Persoon',
  'http://www.w3.org/ns/person#Person',
  'http://data.vlaanderen.be/ns/persoon#Persoon',
];

const PERSON_GIVEN_NAME_PREDICATES = [
  FOAF_FIRST_NAME,
  FOAF_FAMILY_NAME,
  PERSOON_GEBRUIKTE_VOORNAAM,
];
const PERSON_FAMILY_NAME_PREDICATES = [
  FOAF_FIRST_NAME,
  FOAF_FAMILY_NAME,
  PERSOON_GEBRUIKTE_VOORNAAM,
];
const PERSON_SINGLE_FAMILY_NAME_PREDICATES = [FOAF_FAMILY_NAME];

const RESULT_LIMIT = 50;

const SPARQL_PREFIXES = `PREFIX person: <http://www.w3.org/ns/person#>
PREFIX foaf: <http://xmlns.com/foaf/0.1/>
PREFIX persoon: <http://data.vlaanderen.be/ns/persoon#>
PREFIX besluit: <http://data.vlaanderen.be/ns/besluit#>
PREFIX mandaat: <http://data.vlaanderen.be/ns/mandaat#>
PREFIX org: <http://www.w3.org/ns/org#>
PREFIX skos: <http://www.w3.org/2004/02/skos/core#>
PREFIX rdfs: <http://www.w3.org/2000/01/rdf-schema#>
PREFIX dct: <http://purl.org/dc/terms/>`;

interface EntityLabelPath {
  type: string;
  path: string;
  pathToLabel?: string;
}

const ENTITY_LABEL_PATHS: EntityLabelPath[] = [
  {
    type: MANDAAT_TYPE,
    path: '^org:hasPost / mandaat:isTijdspecialisatieVan? / besluit:bestuurt',
    pathToLabel: 'org:role',
  },
];

export interface EntityUriCandidate {
  uri: string;
  label?: string;
  givenName?: string;
  familyName?: string;
  types: string[];
  typeMatchesExpected: boolean;
}

export type EntityUriLookupResult =
  | { status: 'found'; candidate: EntityUriCandidate }
  | { status: 'multiple'; candidates: EntityUriCandidate[] }
  | { status: 'not-found' };

export interface EntityUriVerification {
  exists: boolean;
  types: string[];
  typeMatchesExpected: boolean;
}

export interface LookupBinding {
  uri?: { value: string };
  label?: { value: string };
  givenName?: { value: string };
  familyName?: { value: string };
  fullName?: { value: string };
  actualType?: { value: string };
}

interface ScoredCandidate {
  candidate: EntityUriCandidate;
  exact: boolean;
}

function virtuosoContainsLiteral(value: string): string {
  const escaped = normaliseEntityText(value).replace(/['\\]/g, '\\$&');
  return sparqlEscapeString(`'${escaped}'`);
}

function isPersonType(type: string): boolean {
  return PERSON_TYPES.includes(type);
}

function matchesExpectedType(types: string[], expectedType: string): boolean {
  if (isPersonType(expectedType)) {
    return types.some((type) => isPersonType(type));
  }
  return types.includes(expectedType);
}

function nameTokenPairs(entityText: string): [string, string][] {
  const tokens = normaliseEntityText(entityText)
    .split(' ')
    .filter((token) => token.length > 1);
  const pairs: [string, string][] = [];
  for (const given of tokens) {
    for (const family of tokens) {
      if (given !== family) {
        pairs.push([given, family]);
      }
    }
  }
  return pairs;
}

function personUnitConstraint(administrativeUnitUri?: string): string {
  if (!administrativeUnitUri) {
    return '';
  }
  return `?mandataris mandaat:isBestuurlijkeAliasVan ?uri .
    ?mandataris org:holds / ^org:hasPost / mandaat:isTijdspecialisatieVan? / besluit:bestuurt ${sparqlEscapeUri(administrativeUnitUri)} .`;
}

function buildPersonLookupQuery(
  entityText: string,
  administrativeUnitUri?: string,
): string {
  const text = normaliseEntityText(entityText);
  const tokens = text.split(' ').filter(Boolean);
  const unitConstraint = personUnitConstraint(administrativeUnitUri);
  if (tokens.length === 1) {
    return `${SPARQL_PREFIXES}
SELECT DISTINCT ?uri ?familyName ?actualType WHERE {
  VALUES ?actualType {
    foaf:Person
    person:Persoon
    person:Person
    persoon:Persoon
  }
  ?uri a ?actualType .
  ${unitConstraint}
  VALUES ?lastnamePred {
    ${PERSON_SINGLE_FAMILY_NAME_PREDICATES.map(sparqlEscapeUri).join('\n    ')}
  }
  ?uri ?lastnamePred ?familyName .
  ?familyName bif:contains ${virtuosoContainsLiteral(tokens[0] as string)} .
} LIMIT ${RESULT_LIMIT}`;
  }

  const pairs = nameTokenPairs(entityText);
  const branches: string[] = [];
  for (const [given, family] of pairs) {
    branches.push(`{
      VALUES ?firstnamePred {
        ${PERSON_GIVEN_NAME_PREDICATES.map(sparqlEscapeUri).join('\n        ')}
      }
      VALUES ?lastnamePred {
        ${PERSON_FAMILY_NAME_PREDICATES.map(sparqlEscapeUri).join('\n        ')}
      }
      ?uri ?firstnamePred ?givenName .
      ?uri ?lastnamePred ?familyName .
      ?givenName bif:contains ${virtuosoContainsLiteral(given)} .
      ?familyName bif:contains ${virtuosoContainsLiteral(family)} .
    }`);
  }
  branches.push(`{
      ?uri foaf:name ?fullName .
      ?fullName bif:contains ${virtuosoContainsLiteral(text)} .
    }`);

  return `${SPARQL_PREFIXES}
SELECT DISTINCT ?uri ?givenName ?familyName ?fullName ?actualType WHERE {
  VALUES ?actualType {
    foaf:Person
    person:Persoon
    person:Person
    persoon:Persoon
  }
  ?uri a ?actualType .
  ${unitConstraint}
  ${branches.join('\n  UNION\n  ')}
} LIMIT ${RESULT_LIMIT}`;
}

function buildNonPersonLookupQuery(
  type: string,
  entityText: string,
  administrativeUnitUri?: string,
): string {
  const textLiteral = virtuosoContainsLiteral(entityText);
  const pathConfig = ENTITY_LABEL_PATHS.find(({ type: configType }) => {
    return configType === type;
  });
  const pathConstraint =
    pathConfig && administrativeUnitUri
      ? `?uri ${pathConfig.path} ${sparqlEscapeUri(administrativeUnitUri)} .`
      : '';
  const labelPath = pathConfig?.pathToLabel
    ? `?uri ${pathConfig.pathToLabel} ?labelSubject .
    `
    : '';
  const labelSubject = pathConfig?.pathToLabel ? '?labelSubject' : '?uri';
  return `${SPARQL_PREFIXES}
SELECT DISTINCT ?uri ?label ?actualType WHERE {
  VALUES ?p { skos:prefLabel rdfs:label dct:title }
  ?uri a ?actualType .
  ${pathConstraint}
  {
    ${labelPath}${labelSubject} ?p ?label .
    ?label bif:contains ${textLiteral} .
  }
} LIMIT ${RESULT_LIMIT}`;
}

export function buildEntityLookupQuery(
  type: string,
  entityText: string,
  options: { administrativeUnitUri?: string } = {},
): string {
  if (isPersonType(type)) {
    return buildPersonLookupQuery(entityText, options.administrativeUnitUri);
  }
  return buildNonPersonLookupQuery(
    type,
    entityText,
    options.administrativeUnitUri,
  );
}

export function buildMandatarisLookupQuery(
  mandaatUri: string,
  persoonUri: string,
): string {
  return `${SPARQL_PREFIXES}
SELECT DISTINCT ?uri WHERE {
  ?uri a mandaat:Mandataris .
  ?uri org:holds ${sparqlEscapeUri(mandaatUri)} .
  ?uri mandaat:isBestuurlijkeAliasVan ${sparqlEscapeUri(persoonUri)} .
} LIMIT 10`;
}

export function buildEntityUriVerificationQuery(uri: string): string {
  return `SELECT DISTINCT ?type WHERE {
    ${sparqlEscapeUri(uri)} a ?type .
  }`;
}

function namesMatchExactly(
  givenName: string,
  familyName: string,
  target: string,
): boolean {
  const givenTokens = normaliseEntityText(givenName).split(' ').filter(Boolean);
  const familyTokens = normaliseEntityText(familyName)
    .split(' ')
    .filter(Boolean);
  const targetTokens = target.split(' ').filter(Boolean);
  if (!givenTokens.length || !familyTokens.length) {
    return false;
  }
  const candidateTokens = [...givenTokens, ...familyTokens].sort();
  return (
    candidateTokens.length === targetTokens.length &&
    candidateTokens.every((token, index) => token === targetTokens[index])
  );
}

interface GroupedBindingEntry {
  labels: Set<string>;
  givenNames: Set<string>;
  familyNames: Set<string>;
  fullNames: Set<string>;
  types: Set<string>;
}

function groupBindingsByUri(
  bindings: LookupBinding[],
): Map<string, GroupedBindingEntry> {
  const grouped = new Map<string, GroupedBindingEntry>();
  for (const binding of bindings) {
    const uri = binding.uri?.value;
    if (!uri) {
      continue;
    }
    let entry = grouped.get(uri);
    if (!entry) {
      entry = {
        labels: new Set(),
        givenNames: new Set(),
        familyNames: new Set(),
        fullNames: new Set(),
        types: new Set(),
      };
      grouped.set(uri, entry);
    }
    if (binding.label?.value) {
      entry.labels.add(binding.label.value);
    }
    if (binding.givenName?.value) {
      entry.givenNames.add(binding.givenName.value);
    }
    if (binding.familyName?.value) {
      entry.familyNames.add(binding.familyName.value);
    }
    if (binding.fullName?.value) {
      entry.fullNames.add(binding.fullName.value);
    }
    if (binding.actualType?.value) {
      entry.types.add(binding.actualType.value);
    }
  }
  return grouped;
}

function firstSorted(values: Set<string>): string | undefined {
  return [...values].sort()[0];
}

function scoreCandidate(
  uri: string,
  entry: GroupedBindingEntry,
  type: string,
  target: string,
): ScoredCandidate {
  const givenName = firstSorted(entry.givenNames);
  const familyName = firstSorted(entry.familyNames);
  const fullName = firstSorted(entry.fullNames);
  const fallbackLabel = [givenName, familyName].filter(Boolean).join(' ');
  const label =
    firstSorted(entry.labels) || fullName || fallbackLabel || undefined;
  const exactLabel = label ? normaliseEntityText(label) === target : false;
  const exactPersonName =
    isPersonType(type) &&
    [...entry.givenNames].some((given) =>
      [...entry.familyNames].some((family) =>
        namesMatchExactly(given, family, target),
      ),
    );
  const types = [...entry.types].sort();
  const candidate: EntityUriCandidate = {
    uri,
    label,
    givenName,
    familyName,
    types,
    typeMatchesExpected: matchesExpectedType(types, type),
  };
  return { candidate, exact: exactLabel || exactPersonName };
}

function scoreEntityUriCandidates(
  bindings: LookupBinding[],
  type: string,
  entityText: string,
): ScoredCandidate[] {
  const target = normaliseEntityText(entityText);
  const grouped = groupBindingsByUri(bindings);
  const scored = [...grouped].map(([uri, entry]) =>
    scoreCandidate(uri, entry, type, target),
  );
  scored.sort((a, b) => {
    if (a.exact !== b.exact) {
      return a.exact ? -1 : 1;
    }
    return (a.candidate.label ?? a.candidate.uri).localeCompare(
      b.candidate.label ?? b.candidate.uri,
    );
  });
  return scored;
}

export function rankEntityUriCandidates(
  bindings: LookupBinding[],
  type: string,
  entityText: string,
): EntityUriCandidate[] {
  return scoreEntityUriCandidates(bindings, type, entityText).map(
    ({ candidate }) => candidate,
  );
}

async function queryLookup(
  query: string,
  endpoint: string,
): Promise<LookupBinding[]> {
  const result = await executeQuery<LookupBinding>({ query, endpoint });
  return result.results.bindings;
}

function cachedPromise<T>(
  cache: Map<string, Promise<T>>,
  key: string,
  create: () => Promise<T>,
): Promise<T> {
  const cached = cache.get(key);
  if (cached) {
    return cached;
  }
  const promise = create().catch((error: unknown) => {
    cache.delete(key);
    throw error;
  });
  cache.set(key, promise);
  return promise;
}

async function performLookup(
  type: string,
  entityText: string,
  administrativeUnitUri: string | undefined,
  endpoint: string,
): Promise<EntityUriLookupResult> {
  const query = buildEntityLookupQuery(type, entityText, {
    administrativeUnitUri,
  });
  const bindings = await queryLookup(query, endpoint);
  const scored = scoreEntityUriCandidates(bindings, type, entityText);
  if (!scored.length) {
    return { status: 'not-found' };
  }
  const exact = scored.filter(({ exact }) => exact);
  const [singleExact] = exact;
  if (exact.length === 1 && singleExact) {
    return {
      status: 'found',
      candidate: singleExact.candidate,
    };
  }
  return {
    status: 'multiple',
    candidates: (exact.length ? exact : scored).map(
      ({ candidate }) => candidate,
    ),
  };
}

const lookupCache = new Map<string, Promise<EntityUriLookupResult>>();

async function performMandatarisLookup(
  mandaatUri: string,
  persoonUri: string,
  endpoint: string,
): Promise<EntityUriLookupResult> {
  const query = buildMandatarisLookupQuery(mandaatUri, persoonUri);
  const bindings = await queryLookup(query, endpoint);
  const uris = [
    ...new Set(
      bindings
        .map((binding) => binding.uri?.value)
        .filter((uri): uri is string => Boolean(uri)),
    ),
  ].sort();
  if (!uris.length) {
    return { status: 'not-found' };
  }
  const candidates: EntityUriCandidate[] = uris.map((uri) => ({
    uri,
    types: [MANDATARIS_TYPE],
    typeMatchesExpected: true,
  }));
  const [singleCandidate] = candidates;
  if (candidates.length === 1 && singleCandidate) {
    return { status: 'found', candidate: singleCandidate };
  }
  return { status: 'multiple', candidates };
}

export function lookupMandatarisUri(
  input: {
    mandaatUri: string;
    persoonUri: string;
  },
  endpoint = CENTRALE_VINDPLAATS_SPARQL_ENDPOINT,
): Promise<EntityUriLookupResult> {
  const mandaatUri = input.mandaatUri.trim();
  const persoonUri = input.persoonUri.trim();
  if (!mandaatUri || !persoonUri) {
    return Promise.resolve({ status: 'not-found' });
  }
  const key = `${endpoint}\u0000mandataris\u0000${mandaatUri}\u0000${persoonUri}`;
  return cachedPromise(lookupCache, key, () =>
    performMandatarisLookup(mandaatUri, persoonUri, endpoint),
  );
}

export function lookupEntityUri(
  input: {
    type: string;
    entityText: string;
    administrativeUnitUri?: string;
    mandaatUri?: string;
    persoonUri?: string;
  },
  endpoint = CENTRALE_VINDPLAATS_SPARQL_ENDPOINT,
): Promise<EntityUriLookupResult> {
  if (input.type === MANDATARIS_TYPE) {
    if (input.mandaatUri && input.persoonUri) {
      return lookupMandatarisUri(
        { mandaatUri: input.mandaatUri, persoonUri: input.persoonUri },
        endpoint,
      );
    }
    return Promise.resolve({ status: 'not-found' });
  }
  const key = `${endpoint}\u0000${input.type}\u0000${input.administrativeUnitUri ?? ''}\u0000${normaliseEntityText(input.entityText)}`;
  return cachedPromise(lookupCache, key, () =>
    performLookup(
      input.type,
      input.entityText,
      input.administrativeUnitUri,
      endpoint,
    ),
  );
}

export function isValidEntityUri(uri: string): boolean {
  const value = uri.trim();
  if (!value || /\s/.test(value)) {
    return false;
  }
  try {
    const parsed = new URL(value);
    return parsed.protocol === 'http:' || parsed.protocol === 'https:';
  } catch {
    return false;
  }
}

const verificationCache = new Map<string, Promise<string[]>>();

export async function verifyEntityUri(
  uri: string,
  expectedType: string,
  endpoint = CENTRALE_VINDPLAATS_SPARQL_ENDPOINT,
): Promise<EntityUriVerification> {
  const trimmedUri = uri.trim();
  const key = `${endpoint}\u0000${trimmedUri}`;
  const query = buildEntityUriVerificationQuery(trimmedUri);
  const types = await cachedPromise(verificationCache, key, () =>
    executeQuery<{ type?: { value: string } }>({
      query,
      endpoint,
    }).then((result) =>
      [
        ...new Set(
          result.results.bindings
            .map((binding) => binding.type?.value)
            .filter((type): type is string => Boolean(type)),
        ),
      ].sort(),
    ),
  );
  return {
    exists: types.length > 0,
    types,
    typeMatchesExpected: matchesExpectedType(types, expectedType),
  };
}

export function clearEntityUriLookupCache() {
  lookupCache.clear();
  verificationCache.clear();
}
