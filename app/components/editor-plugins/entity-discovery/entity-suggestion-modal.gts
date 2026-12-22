import Component from '@glimmer/component';
import { service } from '@ember/service';
import { action } from '@ember/object';
import { fn } from '@ember/helper';
import { on } from '@ember/modifier';
import { tracked } from '@glimmer/tracking';
import { modifier } from 'ember-modifier';
import { eq, not } from 'ember-truth-helpers';
import t from 'ember-intl/helpers/t';
import type IntlService from 'ember-intl/services/intl';
import type CurrentSessionService from 'frontend-gelinkt-notuleren/services/current-session';
import AuModal from '@appuniversum/ember-appuniversum/components/au-modal';
import AuButton from '@appuniversum/ember-appuniversum/components/au-button';
import { CheckIcon } from '@appuniversum/ember-appuniversum/components/icons/check';
import { CrossIcon } from '@appuniversum/ember-appuniversum/components/icons/cross';
import type {
  EntitySuggestion,
  EntityUnit,
} from 'frontend-gelinkt-notuleren/editor-plugins/entity-discovery-plugin';
import {
  getEntityTypeColor,
  getEntityTypeLabel,
  localName,
  type EntityTypeColor,
} from 'frontend-gelinkt-notuleren/utils/entity-types';
import {
  isValidEntityUri,
  lookupEntityUri,
  lookupMandatarisUri,
  verifyEntityUri,
  type EntityUriCandidate,
  type EntityUriLookupResult,
} from 'frontend-gelinkt-notuleren/utils/entity-uri-lookup';
import { MANDATARIS_TYPE } from 'frontend-gelinkt-notuleren/utils/entity-units';

type Sig = {
  Args: {
    unit: EntityUnit;
    types?: string[];
    decisionUri?: string;
    administrativeUnitUri?: string;
    onAccept: (unit: EntityUnit) => string | null;
    onAcceptEverywhere: (unit: EntityUnit) => string | null;
    onReject: (unit: EntityUnit) => void;
    onClose: () => void;
  };
};

interface RelationEntry {
  predicate: string;
  target: string;
}

type ResolutionStatus = 'loading' | 'found' | 'multiple' | 'manual';
type ManualVerification = 'idle' | 'checking' | 'valid' | 'invalid' | 'error';
type UriError = 'syntax' | 'not-found' | 'lookup';

interface EntityResolution {
  status: ResolutionStatus;
  uri: string;
  candidates: EntityUriCandidate[];
  verification: ManualVerification;
  error?: UriError;
  actualTypes: string[];
  typeWarning: boolean;
}

interface EntityEntry {
  key: string;
  suggestion: EntitySuggestion;
  typeLabel: string;
  entityText: string;
  searchText: string;
  color?: EntityTypeColor;
  resolution: EntityResolution;
}

function loadingResolution(): EntityResolution {
  return {
    status: 'loading',
    uri: '',
    candidates: [],
    verification: 'idle',
    actualTypes: [],
    typeWarning: false,
  };
}

function manualResolution(): EntityResolution {
  return {
    status: 'manual',
    uri: '',
    candidates: [],
    verification: 'idle',
    actualTypes: [],
    typeWarning: false,
  };
}

function memberKey(index: number): string {
  return `member-${index}`;
}

const ROOT_KEY = 'root';

export default class EntitySuggestionModal extends Component<Sig> {
  @service declare intl: IntlService;
  @service declare currentSession: CurrentSessionService;
  @tracked errorMessage?: string;
  @tracked resolutions: Record<string, EntityResolution> = {};
  @tracked searchTexts: Record<string, string> = {};
  @tracked accepting: 'accept' | 'accept-everywhere' | null = null;

  lookupGeneration = 0;
  lookupTokens: Record<string, number> = {};
  mandatarisDependencyKey?: string;
  pendingMandatarisLookup?: Promise<void>;

  constructor(owner: unknown, args: Sig['Args']) {
    super(owner, args);
    this.startLookups();
  }

  willDestroy() {
    this.cancelLookups();
    super.willDestroy();
  }

  buildEntry(
    key: string,
    suggestion: EntitySuggestion,
    types: string[],
  ): Omit<EntityEntry, 'resolution' | 'searchText'> {
    return {
      key,
      suggestion,
      typeLabel: getEntityTypeLabel(
        suggestion.type,
        suggestion.typeLabel,
        this.intl,
      ),
      entityText: suggestion.entityText,
      color: getEntityTypeColor(suggestion.type, types),
    };
  }

  get entities(): Omit<EntityEntry, 'resolution' | 'searchText'>[] {
    const types = this.types;
    return [
      this.buildEntry(ROOT_KEY, this.args.unit.root, types),
      ...this.args.unit.members.map((member, index) =>
        this.buildEntry(memberKey(index), member.suggestion, types),
      ),
    ];
  }

  get entityEntries(): EntityEntry[] {
    return this.entities.map((entry) => ({
      ...entry,
      searchText: this.searchTexts[entry.key] ?? entry.suggestion.entityText,
      resolution: this.resolutions[entry.key] ?? loadingResolution(),
    }));
  }

  get canAccept(): boolean {
    if (!this.args.decisionUri || this.accepting) {
      return false;
    }
    const entries = this.entityEntries;
    if (!entries.length) {
      return false;
    }
    return entries.every(
      ({ resolution }) =>
        resolution.status !== 'loading' && Boolean(resolution.uri.trim()),
    );
  }

  get types(): string[] {
    if (this.args.types?.length) {
      return this.args.types;
    }
    return [
      this.args.unit.root.type,
      ...this.args.unit.members.map(({ suggestion }) => suggestion.type),
    ];
  }

  get relations(): RelationEntry[] {
    return (this.args.unit.root.relations ?? []).map((relation) => {
      const targetMember = this.args.unit.members.find(
        ({ suggestion }) =>
          suggestion.id != null && suggestion.id === relation.object.entityId,
      );
      let target: string;
      if (targetMember) {
        const label = getEntityTypeLabel(
          targetMember.suggestion.type,
          targetMember.suggestion.typeLabel,
          this.intl,
        );
        target = `${label}: ${targetMember.suggestion.entityText}`;
      } else if (relation.object.entityText) {
        target = relation.object.entityText;
      } else {
        target = relation.object.uri ?? relation.object.entityId ?? '';
      }
      return { predicate: localName(relation.predicate), target };
    });
  }

  setMemberColor = modifier(
    (element: HTMLElement, [color]: [EntityTypeColor]) => {
      element.style.setProperty('--say-entity-background', color.background);
      element.style.setProperty(
        '--say-entity-background-soft',
        color.backgroundSoft,
      );
      element.style.setProperty('--say-entity-border', color.border);
    },
  );

  formatTypes = (types: string[]): string => types.join(', ');

  setResolution(key: string, resolution: EntityResolution) {
    this.resolutions = { ...this.resolutions, [key]: resolution };
    this.updateDependentLookup(key);
  }

  mandatarisDependencies(): {
    mandaatKey: string;
    persoonKey: string;
  } | null {
    if (this.args.unit.root.type !== MANDATARIS_TYPE) {
      return null;
    }
    const mandaatIndex = this.args.unit.members.findIndex(
      ({ role }) => role === 'mandaat',
    );
    const persoonIndex = this.args.unit.members.findIndex(
      ({ role }) => role === 'persoon',
    );
    if (mandaatIndex === -1 || persoonIndex === -1) {
      return null;
    }
    return {
      mandaatKey: memberKey(mandaatIndex),
      persoonKey: memberKey(persoonIndex),
    };
  }

  memberUriState(key: string): { uri: string; pending: boolean } {
    const resolution = this.resolutions[key];
    if (!resolution || resolution.status === 'loading') {
      return { uri: '', pending: true };
    }
    if (resolution.status === 'manual') {
      if (resolution.verification === 'checking') {
        return { uri: '', pending: true };
      }
      return {
        uri: resolution.verification === 'valid' ? resolution.uri.trim() : '',
        pending: false,
      };
    }
    return { uri: resolution.uri.trim(), pending: false };
  }

  cancelMandatarisLookup() {
    this.lookupTokens[ROOT_KEY] = (this.lookupTokens[ROOT_KEY] ?? 0) + 1;
    this.pendingMandatarisLookup = undefined;
  }

  updateDependentLookup(key: string) {
    const dependencies = this.mandatarisDependencies();
    if (
      !dependencies ||
      (key !== dependencies.mandaatKey && key !== dependencies.persoonKey)
    ) {
      return;
    }
    this.updateMandatarisLookup();
  }

  updateMandatarisLookup() {
    const dependencies = this.mandatarisDependencies();
    if (!dependencies) {
      return;
    }
    const mandaat = this.memberUriState(dependencies.mandaatKey);
    const persoon = this.memberUriState(dependencies.persoonKey);
    if (mandaat.pending || persoon.pending) {
      this.mandatarisDependencyKey = undefined;
      this.cancelMandatarisLookup();
      this.setResolution(ROOT_KEY, loadingResolution());
      return;
    }
    if (!mandaat.uri || !persoon.uri) {
      this.mandatarisDependencyKey = undefined;
      this.cancelMandatarisLookup();
      this.setResolution(ROOT_KEY, manualResolution());
      return;
    }
    const dependencyKey = `${mandaat.uri}\u0000${persoon.uri}`;
    if (dependencyKey === this.mandatarisDependencyKey) {
      return;
    }
    this.mandatarisDependencyKey = dependencyKey;
    this.setResolution(ROOT_KEY, loadingResolution());
    this.pendingMandatarisLookup = this.lookupMandataris(
      mandaat.uri,
      persoon.uri,
      this.lookupGeneration,
    );
  }

  @action
  startLookups() {
    this.lookupGeneration++;
    this.lookupTokens = {};
    this.mandatarisDependencyKey = undefined;
    this.pendingMandatarisLookup = undefined;
    this.errorMessage = undefined;
    const entries = this.entities;
    const hasMandatarisDependencies = Boolean(this.mandatarisDependencies());
    const isMandatarisRoot = (entry: (typeof entries)[number]) =>
      entry.key === ROOT_KEY && entry.suggestion.type === MANDATARIS_TYPE;
    const resolutions: Record<string, EntityResolution> = {};
    for (const entry of entries) {
      if (isMandatarisRoot(entry)) {
        resolutions[ROOT_KEY] = hasMandatarisDependencies
          ? loadingResolution()
          : manualResolution();
      }
    }
    this.resolutions = resolutions;
    this.searchTexts = Object.fromEntries(
      entries.map(({ key, suggestion }) => [key, suggestion.entityText]),
    );
    const generation = this.lookupGeneration;
    for (const entry of entries) {
      if (isMandatarisRoot(entry)) {
        continue;
      }
      void this.lookupEntity(entry.key, entry.suggestion, generation);
    }
  }

  @action
  cancelLookups() {
    this.lookupGeneration++;
  }

  applyLookupResult(key: string, result: EntityUriLookupResult) {
    if (result.status === 'found') {
      this.setResolution(key, {
        status: 'found',
        uri: result.candidate.uri,
        candidates: [],
        verification: 'idle',
        actualTypes: result.candidate.types,
        typeWarning: !result.candidate.typeMatchesExpected,
      });
    } else if (result.status === 'multiple') {
      this.setResolution(key, {
        status: 'multiple',
        uri: '',
        candidates: result.candidates,
        verification: 'idle',
        actualTypes: [],
        typeWarning: false,
      });
    } else {
      this.setResolution(key, manualResolution());
    }
  }

  nextLookupToken(key: string): number {
    const token = (this.lookupTokens[key] ?? 0) + 1;
    this.lookupTokens[key] = token;
    return token;
  }

  isCurrentLookup(key: string, generation: number, token: number): boolean {
    return (
      generation === this.lookupGeneration && token === this.lookupTokens[key]
    );
  }

  handleLookupError(
    key: string,
    generation: number,
    token: number,
    error: unknown,
  ) {
    if (!this.isCurrentLookup(key, generation, token)) {
      return;
    }
    console.error(error);
    this.setResolution(key, {
      ...manualResolution(),
      error: 'lookup',
    });
  }

  async lookupEntity(
    key: string,
    suggestion: EntitySuggestion,
    generation: number,
    entityText = suggestion.entityText,
  ) {
    const token = this.nextLookupToken(key);
    try {
      const result = await lookupEntityUri({
        type: suggestion.type,
        entityText,
        administrativeUnitUri:
          this.args.administrativeUnitUri || this.currentSession.group?.uri,
      });
      if (!this.isCurrentLookup(key, generation, token)) {
        return;
      }
      this.applyLookupResult(key, result);
    } catch (error) {
      this.handleLookupError(key, generation, token, error);
    }
  }

  async lookupMandataris(
    mandaatUri: string,
    persoonUri: string,
    generation: number,
  ) {
    const key = ROOT_KEY;
    const token = this.nextLookupToken(key);
    try {
      const result = await lookupMandatarisUri({ mandaatUri, persoonUri });
      if (!this.isCurrentLookup(key, generation, token)) {
        return;
      }
      this.applyLookupResult(key, result);
    } catch (error) {
      this.handleLookupError(key, generation, token, error);
    }
  }

  @action
  updateSearchText(key: string, event: Event) {
    const searchText = (event.target as HTMLInputElement).value;
    this.searchTexts = { ...this.searchTexts, [key]: searchText };
  }

  @action
  searchEntity(key: string, suggestion: EntitySuggestion) {
    if (suggestion.type === MANDATARIS_TYPE) {
      return;
    }
    const entityText = (this.searchTexts[key] ?? suggestion.entityText).trim();
    if (!entityText) {
      return;
    }
    this.setResolution(key, loadingResolution());
    void this.lookupEntity(key, suggestion, this.lookupGeneration, entityText);
  }

  @action
  searchOnKeydown(
    key: string,
    suggestion: EntitySuggestion,
    event: KeyboardEvent,
  ) {
    if (event.key === 'Enter') {
      event.preventDefault();
      this.searchEntity(key, suggestion);
    }
  }

  @action
  updateUri(key: string, event: Event) {
    const uri = (event.target as HTMLInputElement).value;
    this.setResolution(key, {
      status: 'manual',
      uri,
      candidates: [],
      verification: 'idle',
      actualTypes: [],
      typeWarning: false,
    });
  }

  @action
  selectCandidate(key: string, candidate: EntityUriCandidate) {
    const current = this.resolutions[key];
    if (!current || current.status !== 'multiple') {
      return;
    }
    this.setResolution(key, {
      ...current,
      uri: candidate.uri,
      actualTypes: candidate.types,
      typeWarning: !candidate.typeMatchesExpected,
    });
  }

  isCurrentManualUri(
    resolution: EntityResolution | undefined,
    uri: string,
  ): resolution is EntityResolution {
    return resolution?.status === 'manual' && resolution.uri.trim() === uri;
  }

  @action
  async verifyManualUri(key: string): Promise<boolean> {
    const entry = this.entities.find(({ key: entryKey }) => entryKey === key);
    const resolution = this.resolutions[key];
    if (!entry || !resolution || resolution.status !== 'manual') {
      return false;
    }
    const uri = resolution.uri.trim();
    if (!uri) {
      this.setResolution(key, {
        ...resolution,
        uri: '',
        verification: 'idle',
        error: undefined,
        actualTypes: [],
        typeWarning: false,
      });
      return false;
    }
    if (!isValidEntityUri(uri)) {
      this.setResolution(key, {
        ...resolution,
        uri,
        verification: 'invalid',
        error: 'syntax',
        actualTypes: [],
        typeWarning: false,
      });
      return false;
    }
    if (resolution.verification === 'valid' && resolution.uri.trim() === uri) {
      return true;
    }
    this.setResolution(key, {
      ...resolution,
      uri,
      verification: 'checking',
      error: undefined,
    });
    return this.checkManualUri(key, uri, entry.suggestion.type);
  }

  async checkManualUri(
    key: string,
    uri: string,
    expectedType: string,
  ): Promise<boolean> {
    try {
      const verification = await verifyEntityUri(uri, expectedType);
      const current = this.resolutions[key];
      if (!this.isCurrentManualUri(current, uri)) {
        return false;
      }
      if (!verification.exists) {
        this.setResolution(key, {
          ...current,
          uri,
          verification: 'invalid',
          error: 'not-found',
          actualTypes: verification.types,
          typeWarning: false,
        });
        return false;
      }
      this.setResolution(key, {
        ...current,
        uri,
        verification: 'valid',
        error: undefined,
        actualTypes: verification.types,
        typeWarning: !verification.typeMatchesExpected,
      });
      return true;
    } catch (error) {
      console.error(error);
      const current = this.resolutions[key];
      if (this.isCurrentManualUri(current, uri)) {
        this.setResolution(key, {
          ...current,
          uri,
          verification: 'error',
          error: 'lookup',
        });
      }
      return false;
    }
  }

  errorMessageFor = (resolution: EntityResolution): string | undefined => {
    switch (resolution.error) {
      case 'syntax':
        return this.intl.t('entity-discovery.uri-invalid-syntax');
      case 'not-found':
        return this.intl.t('entity-discovery.uri-not-found');
      case 'lookup':
        return this.intl.t('entity-discovery.uri-lookup-failed');
      default:
        return undefined;
    }
  };

  officialUriFor(key: string): string {
    return this.resolutions[key]?.uri.trim() ?? '';
  }

  unitWithOfficialUris(): EntityUnit {
    const unit = this.args.unit;
    return {
      ...unit,
      root: {
        ...unit.root,
        officialUri: this.officialUriFor(ROOT_KEY),
      },
      members: unit.members.map((member, index) => ({
        ...member,
        suggestion: {
          ...member.suggestion,
          officialUri: this.officialUriFor(memberKey(index)),
        },
      })),
    };
  }

  async verifyManualEntries(): Promise<boolean> {
    let allValid = true;
    for (const entry of this.entities) {
      const resolution = this.resolutions[entry.key];
      if (resolution?.status === 'manual') {
        const valid = await this.verifyManualUri(entry.key);
        if (!valid) {
          allValid = false;
        }
      }
    }
    return allValid;
  }

  async acceptWith(
    accepting: 'accept' | 'accept-everywhere',
    accept: (unit: EntityUnit) => string | null,
  ) {
    this.errorMessage = undefined;
    if (!this.canAccept) {
      return;
    }
    this.accepting = accepting;
    try {
      if (!(await this.verifyManualEntries())) {
        return;
      }
      if (
        this.resolutions[ROOT_KEY]?.status === 'loading' &&
        this.pendingMandatarisLookup
      ) {
        await this.pendingMandatarisLookup;
      }
      if (
        this.entityEntries.some(
          ({ resolution }) =>
            resolution.status === 'loading' || !resolution.uri.trim(),
        )
      ) {
        return;
      }
      const errorKey = accept(this.unitWithOfficialUris());
      if (errorKey) {
        this.errorMessage = this.intl.t(errorKey);
        return;
      }
      this.args.onClose();
    } finally {
      this.accepting = null;
    }
  }

  @action
  async accept() {
    await this.acceptWith('accept', (unit) => this.args.onAccept(unit));
  }

  @action
  async acceptEverywhere() {
    await this.acceptWith('accept-everywhere', (unit) =>
      this.args.onAcceptEverywhere(unit),
    );
  }

  @action
  reject() {
    this.args.onReject(this.args.unit);
    this.args.onClose();
  }

  <template>
    <AuModal
      @title={{t 'entity-discovery.suggested-entity'}}
      @modalOpen={{true}}
      @closeModal={{@onClose}}
      as |Modal|
    >
      <Modal.Body>
        <div>
          <ul class='say-entity-uri-list'>
            {{#each this.entityEntries key='key' as |entry|}}
              <li class='say-entity-uri-list__item'>
                <div class='say-entity-uri-list__heading'>
                  {{#if entry.color}}
                    <span
                      class='say-entity-member-swatch'
                      {{this.setMemberColor entry.color}}
                    ></span>
                  {{/if}}
                  <span><strong>{{entry.typeLabel}}:</strong>
                    {{entry.entityText}}</span>
                </div>
                <div class='say-entity-uri'>
                  <div class='say-entity-uri__search'>
                    <label class='say-entity-mention__uri-label'>
                      {{t 'entity-discovery.search-text'}}
                      <input
                        type='text'
                        class='say-entity-mention__uri-input'
                        value={{entry.searchText}}
                        placeholder={{t
                          'entity-discovery.search-text-placeholder'
                        }}
                        {{on 'input' (fn this.updateSearchText entry.key)}}
                        {{on
                          'keydown'
                          (fn this.searchOnKeydown entry.key entry.suggestion)
                        }}
                      />
                    </label>
                    <button
                      type='button'
                      class='say-entity-uri__search-button'
                      {{on
                        'click'
                        (fn this.searchEntity entry.key entry.suggestion)
                      }}
                    >
                      {{t 'entity-discovery.search'}}
                    </button>
                  </div>
                  {{#if (eq entry.resolution.status 'loading')}}
                    <p class='say-entity-uri__status'>
                      {{t 'entity-discovery.uri-searching'}}
                    </p>
                  {{/if}}
                  {{#if (eq entry.resolution.status 'multiple')}}
                    <p class='say-entity-uri__status'>
                      {{t 'entity-discovery.uri-multiple-matches'}}
                    </p>
                    <ul class='say-entity-uri__candidates'>
                      {{#each entry.resolution.candidates as |candidate|}}
                        <li>
                          <div class='say-entity-uri__candidate'>
                            <label class='say-entity-uri__candidate-label'>
                              <input
                                type='radio'
                                name='entity-uri-{{entry.key}}'
                                checked={{eq
                                  entry.resolution.uri
                                  candidate.uri
                                }}
                                {{on
                                  'change'
                                  (fn this.selectCandidate entry.key candidate)
                                }}
                              />
                              <span>{{candidate.label}}</span>
                            </label>
                            <a
                              href={{candidate.uri}}
                              target='_blank'
                              rel='noopener noreferrer'
                            ><code>{{candidate.uri}}</code></a>
                          </div>
                        </li>
                      {{/each}}
                    </ul>
                  {{/if}}
                  {{#unless (eq entry.resolution.status 'loading')}}
                    <label class='say-entity-mention__uri-label'>
                      {{t 'entity-discovery.entity-uri'}}
                      <input
                        type='text'
                        class='say-entity-mention__uri-input'
                        value={{entry.resolution.uri}}
                        placeholder={{t 'entity-discovery.uri-placeholder'}}
                        {{on 'input' (fn this.updateUri entry.key)}}
                        {{on 'blur' (fn this.verifyManualUri entry.key)}}
                      />
                    </label>
                  {{/unless}}
                  {{#if entry.resolution.error}}
                    <p class='say-entity-mention-error' role='alert'>
                      {{this.errorMessageFor entry.resolution}}
                    </p>
                  {{/if}}
                  {{#if (eq entry.resolution.verification 'checking')}}
                    <p class='say-entity-uri__status'>
                      {{t 'entity-discovery.uri-checking'}}
                    </p>
                  {{/if}}
                  {{#if (eq entry.resolution.verification 'valid')}}
                    <p class='say-entity-uri__status'>
                      {{t 'entity-discovery.uri-verified'}}
                    </p>
                  {{/if}}
                  {{#if entry.resolution.typeWarning}}
                    <p class='say-entity-uri__warning' role='status'>
                      {{t 'entity-discovery.uri-type-warning'}}
                      {{this.formatTypes entry.resolution.actualTypes}}
                    </p>
                  {{/if}}
                </div>
              </li>
            {{/each}}
          </ul>
          {{#if this.relations.length}}
            <div class='au-u-margin-top-small'>
              <p class='au-u-margin-bottom-tiny'>
                <strong>{{t 'entity-discovery.relations'}}:</strong>
              </p>
              <ul class='say-entity-relation-list'>
                {{#each this.relations as |relation|}}
                  <li><code>{{relation.predicate}}</code>
                    <span
                      class='say-entity-relation-arrow'
                      aria-hidden='true'
                    ></span>
                    {{relation.target}}</li>
                {{/each}}
              </ul>
            </div>
          {{/if}}
          {{#if this.errorMessage}}
            <p class='say-entity-mention-error' role='alert'>
              {{this.errorMessage}}
            </p>
          {{/if}}
        </div>
      </Modal.Body>
      <Modal.Footer>
        <AuButton
          @icon={{CheckIcon}}
          @disabled={{not this.canAccept}}
          @loading={{eq this.accepting 'accept'}}
          {{on 'click' this.accept}}
        >
          {{t 'entity-discovery.accept'}}
        </AuButton>
        <AuButton
          @skin='secondary'
          @disabled={{not this.canAccept}}
          @loading={{eq this.accepting 'accept-everywhere'}}
          {{on 'click' this.acceptEverywhere}}
        >
          {{t 'entity-discovery.accept-everywhere'}}
        </AuButton>
        <AuButton
          @skin='secondary'
          @icon={{CrossIcon}}
          {{on 'click' this.reject}}
        >
          {{t 'entity-discovery.reject'}}
        </AuButton>
      </Modal.Footer>
    </AuModal>
  </template>
}
