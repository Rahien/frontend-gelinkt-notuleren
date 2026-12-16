import type { EditorState } from '@lblod/ember-rdfa-editor';
import { hasOutgoingNamedNodeTriple } from '@lblod/ember-rdfa-editor-lblod-plugins/utils/namespace';
import {
  RDF,
  BESLUIT,
} from '@lblod/ember-rdfa-editor-lblod-plugins/utils/constants';
export const BEHANDELING_SHAPE_URI =
  'https://data.vlaanderen.be/shacl/besluit-publicatie#BehandelingVanAgendapuntShape';
export const BESLUIT_SHAPE_URI =
  'https://data.vlaanderen.be/shacl/besluit-publicatie#BesluitShape';

export interface EntityDiscoveryContext {
  uri: string;
  shape?: string;
  shapeTurtle?: string;
  label?: string;
  type?: string;
}

export function findBesluitUri(state: EditorState): string | undefined {
  let uri: string | undefined;
  state.doc.descendants((node) => {
    if (uri || node.type !== state.schema.nodes.block_rdfa) {
      return !uri;
    }
    if (
      !hasOutgoingNamedNodeTriple(node.attrs, RDF('type'), BESLUIT('Besluit'))
    ) {
      return true;
    }
    const attrs = node.attrs as { subject?: unknown };
    if (typeof attrs.subject === 'string' && attrs.subject) {
      uri = attrs.subject;
    }
    return false;
  });
  return uri;
}
