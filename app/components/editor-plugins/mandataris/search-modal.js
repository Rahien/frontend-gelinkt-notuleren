import Component from '@glimmer/component';
// `tracked-built-ins` is used for the tracked array: the search results are replaced as a
// whole, and this wrapper makes sure the template updates when that happens.
import { tracked } from 'tracked-built-ins';
import { action } from '@ember/object';
import { service } from '@ember/service';
// `restartableTask` cancels the previous search when the author types again. Without it,
// a slow request for an old query could overwrite the results of a newer query.
import { restartableTask, timeout } from 'ember-concurrency';
// Helpers for talking to the app's SPARQL endpoint. The escaping helpers are essential:
// the search term is user input and is interpolated into the query.
import {
  executeQuery,
  sparqlEscapeString,
  sparqlEscapeUri,
} from '@lblod/ember-rdfa-editor-lblod-plugins/utils/sparql-helpers';
// Used to show the period of each found mandataris next to the name.
import { formatMandatarisPeriod } from 'frontend-gelinkt-notuleren/utils/mandataris-date-range';

// The regular SPARQL endpoint of the application. The search is limited to mandatees of
// the current administrative unit (see the query below), so this is the correct data
// source.
const ENDPOINT = '/sparql';
// Debounce delay: the query should not run on every keystroke. 300ms is long enough to
// batch fast typing and short enough to feel responsive.
const SEARCH_DEBOUNCE_MS = 300;
// Keep the result list manageable. The author refines the search instead of scrolling
// through every mandatee of the unit.
const SEARCH_LIMIT = 10;

/**
 * Search/replace modal for mandatarissen.
 *
 * The same component is used for two actions:
 *  - inserting a new mandataris at the cursor (rendered by `sidebar-insert`);
 *  - replacing an existing mandataris (rendered by the `view` node component).
 *
 * The differences are passed in via arguments (`title`, `submitLabel`, `insertStatement`,
 * optional `deleteStatement`), so the search behaviour and the layout only exist once.
 */
export default class MandatarisSearchModalComponent extends Component {
  // `currentSession.group` provides the administrative unit whose mandatees can be linked.
  @service currentSession;
  // Translations, so the modal follows the language of the application.
  @service intl;

  // The current text in the search field.
  @tracked searchValue = '';
  // The mandataris the author explicitly clicked. The leading underscore marks it as the
  // "raw" selection: `selectedMandataris` below falls back to the first result when the
  // author has not clicked anything yet.
  @tracked _selectedMandataris;
  // The current search results.
  @tracked mandatarissen = tracked([]);
  // URIs of the mandatarissen that are already present in the document. Filled in
  // `didInsert` and used to prevent the same mandatee being linked twice.
  @tracked includedMandatarissen = [];

  /**
   * Determines which mandatarissen are already in the document.
   *
   * The serialised HTML is used because it is a simple snapshot of the whole document and
   * it contains exactly the markers the node's serialisation code writes: the
   * `data-ember-node` attribute identifies our references, and `about` is the RDFa subject
   * (the mandataris URI) emitted by `renderRdfaAware`. Note that this is `about` and not
   * `resource`: that is the attribute the rdfa-aware rendering uses.
   */
  @action
  didInsert() {
    const parser = new DOMParser();
    const document = parser.parseFromString(
      this.args.controller.htmlContent ?? '',
      'text/html',
    );
    this.includedMandatarissen = Array.from(
      document.querySelectorAll('[data-ember-node="mandataris-view"]'),
    )
      .map((element) => element.getAttribute('about'))
      .filter(Boolean);
  }

  /**
   * Queries the backend for mandatees of the current administrative unit.
   *
   * The task is restartable, so typing another character cancels the previous run instead
   * of racing it. `timeout` implements the debounce: because the task is restartable,
   * performing it again during the timeout simply cancels the waiting run.
   */
  fetchMandatarissen = restartableTask(async (searchString) => {
    const value = searchString.trim();
    const eenheidUri = this.currentSession.group?.uri;
    // Empty searches and users without an administrative unit have nothing to search for.
    // Clearing the results in that case keeps the template's "type to search" state
    // correct.
    if (!value || !eenheidUri) {
      this.mandatarissen = tracked([]);
      return;
    }

    await timeout(SEARCH_DEBOUNCE_MS);

    // Only mandatees that actually hold a mandate in the current administrative unit are
    // offered. The chain `mandaat ^org:hasPost / mandaat:isTijdspecialisatieVan /
    // besluit:bestuurt` is how the data model links a mandatee to a bestuurseenheid.
    // Searching happens on the family name because that is what people usually type.
    const query = /* sparql */ `
      PREFIX mandaat: <http://data.vlaanderen.be/ns/mandaat#>
      PREFIX foaf: <http://xmlns.com/foaf/0.1/>
      PREFIX org: <http://www.w3.org/ns/org#>
      PREFIX generiek: <https://data.vlaanderen.be/ns/generiek#>
      PREFIX besluit: <http://data.vlaanderen.be/ns/besluit#>
      PREFIX persoon: <https://data.vlaanderen.be/ns/persoon#>
      PREFIX skos: <http://www.w3.org/2004/02/skos/core#>

      SELECT DISTINCT ?s ?fname ?lname ?label ?start ?end WHERE {
        ?s a mandaat:Mandataris.
        ?s mandaat:isBestuurlijkeAliasVan ?persoon.
        ?persoon foaf:familyName ?lname.
        ?persoon persoon:gebruikteVoornaam ?fname.
        FILTER(CONTAINS(LCASE(?lname), ${sparqlEscapeString(value)}))
        ?s org:holds ?mandaat.
        ?mandaat org:role / skos:prefLabel ?label.
        ?s mandaat:start ?start .
        OPTIONAL {
          ?s mandaat:einde ?end .
        }
        ?mandaat ^org:hasPost / mandaat:isTijdspecialisatieVan / besluit:bestuurt ${sparqlEscapeUri(
          eenheidUri,
        )}.
      } limit ${SEARCH_LIMIT}
    `;

    const response = await executeQuery({ query, endpoint: ENDPOINT });

    // Map the raw bindings to a small view model. The display fields are intentionally
    // precomputed here: the modal only needs to render them, and the same object is later
    // passed to `createMandatarisAttrs` when the author inserts the mandatee.
    this.mandatarissen = tracked(
      response.results.bindings.map((binding) => {
        const firstName = binding.fname.value;
        const lastName = binding.lname.value;
        return {
          // The mandataris URI becomes the RDFa subject of the inserted node.
          uri: binding.s.value,
          firstName,
          lastName,
          label: binding.label.value,
          start: binding.start.value,
          end: binding.end?.value ?? '',
          period: formatMandatarisPeriod(
            binding.start.value,
            binding.end?.value,
          ),
          fullName: [firstName, lastName].filter(Boolean).join(' '),
        };
      }),
    );
  });

  /**
   * Called on every change of the search field.
   *
   * The current selection is cleared because it referred to a result of the previous
   * query; keeping it would allow inserting a mandatee that is no longer visible.
   */
  @action
  updateFilter(event) {
    this.searchValue = event.target.value;
    this._selectedMandataris = null;
    this.fetchMandatarissen.perform(this.searchValue);
  }

  // Explicitly select a result. Kept as an action so the template can pass it to `fn`.
  @action
  selectMandataris(mandataris) {
    this._selectedMandataris = mandataris;
  }

  /**
   * The result that will be inserted.
   *
   * Falling back to the first result means the author can type a name, press the insert
   * button (or use the keyboard flow) without first having to click a result.
   */
  get selectedMandataris() {
    return this._selectedMandataris ?? this.mandatarissen?.[0];
  }

  // The modal is reused for insert and replace. The caller may override the title and
  // submit label (replace mode does), otherwise the insert wording is used.
  get title() {
    return this.args.title ?? this.intl.t('mandataris-plugin.insert-statement');
  }

  get submitLabel() {
    return (
      this.args.submitLabel ?? this.intl.t('mandataris-plugin.insert-statement')
    );
  }

  // Used by the template to mark (and disable) mandatees that are already linked in the
  // document, preventing accidental duplicate references.
  isInserted = (mandataris) =>
    this.includedMandatarissen.includes(mandataris.uri);
}
