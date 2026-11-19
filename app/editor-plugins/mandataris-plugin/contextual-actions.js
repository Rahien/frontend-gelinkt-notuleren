// Every action in the contextual menu needs an id. The id of this action is generated per
// invocation (the editor only requires it to be unique), while the group id below is
// stable so the group can be recognised in the menu.
import { v4 as uuidv4 } from 'uuid';
// `findAncestors` walks up from the current selection, which is how we check whether the
// cursor is inside a decision.
import { findAncestors } from '@lblod/ember-rdfa-editor/utils/position-utils';
// The same RDFa predicates/classes the rest of the application uses to identify a
// decision (`rdf:type besluit:Besluit`).
import { hasOutgoingNamedNodeTriple } from '@lblod/ember-rdfa-editor-lblod-plugins/utils/namespace';
import {
  BESLUIT,
  RDF,
} from '@lblod/ember-rdfa-editor-lblod-plugins/utils/constants';
// Translations are read from the editor state so the action label follows the document
// language.
import { getTranslationFunction } from '@lblod/ember-rdfa-editor-lblod-plugins/utils/translation';
// The command that opens the same modal as the sidebar button.
import { openMandatarisModalCommand } from './index';

// Stable id for the group. A UUID is used instead of a readable string to guarantee that
// it cannot collide with a group registered by another plugin. Keeping it in a constant
// makes it possible to look the group up (e.g. for tests or future menu customisation).
const MANDATARIS_ACTION_GROUP_ID =
  'mandataris-action-group-4f8e8fc4-6c9c-4f9d-bb6e-4c1a1e2a8e4c';

/**
 * Returns whether the cursor is inside a decision.
 *
 * The action is only useful there: a mandataris reference has to be linked to a decision,
 * and this plugin does not support inserting an unlinked reference. Using the same
 * `rdf:type besluit:Besluit` test as the rest of the app keeps the definition of "inside a
 * decision" consistent (including for decisions created from templates).
 */
function isInDecision(state) {
  return Boolean(
    findAncestors(state.selection.$from, (node) =>
      hasOutgoingNamedNodeTriple(node.attrs, RDF('type'), BESLUIT('Besluit')),
    )[0],
  );
}

/**
 * Factory that returns the contextual-action getter expected by the editor.
 *
 * The editor calls the returned function for every selection change, with the current
 * state and the text the author typed in the contextual/slash menu. Returning an empty
 * array means "do not offer this action", which is how the action is hidden outside a
 * decision.
 */
export function getMandatarisActionGroups() {
  return function (state, searchQuery) {
    // Hide the action outside decisions. This mirrors the sidebar's disabled state, so
    // both entry points behave the same way.
    if (!isInDecision(state)) return [];

    // The label is translated, so the author sees the action in the document's language
    // and can also find it by typing that translated name.
    const label = getTranslationFunction(state)(
      'mandataris-plugin.type',
      'Mandataris',
    );
    // Match the typed query against the translated label. An empty query matches
    // everything, which is what makes the action show up in the initial menu.
    const matchesSearch =
      !searchQuery ||
      label.toLocaleLowerCase().includes(searchQuery.toLocaleLowerCase());

    return [
      {
        id: MANDATARIS_ACTION_GROUP_ID,
        getActions() {
          // Filtering here (rather than returning the action and letting the editor
          // filter it) keeps the "no matches" state correct: the group is not offered at
          // all if the label does not match.
          if (!matchesSearch) return [];
          return [
            {
              // A fresh id per action instance, as required by the action API.
              id: uuidv4(),
              label,
              group: MANDATARIS_ACTION_GROUP_ID,
              // Opening the modal is the only thing the action does. The actual insertion
              // is handled by the sidebar component, which shares the modal state.
              command: openMandatarisModalCommand(),
            },
          ];
        },
      },
    ];
  };
}
