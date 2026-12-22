import type { PNode } from '@lblod/ember-rdfa-editor';

export interface EditorPlainText {
  text: string;
  /**
   * The ProseMirror position of each character in `text`, or `null` for the
   * newlines inserted between blocks (which are not part of the document).
   */
  positions: (number | null)[];
}

/**
 * Extract the visible text of a ProseMirror document as plain text, with block
 * boundaries represented by newlines. The returned `positions` array maps each
 * character back to its document position so character offsets returned by the
 * extraction service can be turned into editor decorations.
 */
export function extractPlainText(doc: PNode): EditorPlainText {
  let text = '';
  const positions: (number | null)[] = [];
  let firstBlock = true;

  const append = (value: string, position: number | null) => {
    text += value;
    for (let i = 0; i < value.length; i++) {
      positions.push(position);
    }
  };

  const appendBlockSeparator = () => {
    if (!firstBlock) {
      text += '\n';
      positions.push(null);
    }
    firstBlock = false;
  };

  doc.descendants((node, pos) => {
    if (node.isText) {
      const value = node.text ?? '';
      text += value;
      for (let i = 0; i < value.length; i++) {
        positions.push(pos + i);
      }
      return false;
    }

    if (node.isLeaf) {
      const leafText = node.type.spec.leafText?.(node);
      const value = leafText ?? (node.type.name === 'hard_break' ? '\n' : '');
      if (node.isBlock && value) {
        appendBlockSeparator();
      }
      if (value) {
        append(value, pos);
      }
      return false;
    }

    if (node.isTextblock) {
      appendBlockSeparator();
    }
    return true;
  });

  return { text, positions };
}
