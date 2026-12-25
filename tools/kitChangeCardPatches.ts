/**
 * @module
 * The kit patches that let a ChangeCard show plain words (#4329): the text of any block before and
 * after a change, each side named, with a place held for an old text that is still being read. The
 * card's sum form, one line of a note with its sum, stays as it was. Its style is
 * `CHANGE_CARD_WORDS_CSS` (`packages/ui/src/kitChangeCard.ts`). Applied with the other patches by
 * `tools/kitPatches.ts`.
 *
 * ```mermaid
 * flowchart LR
 *   CARD["ChangeCard"] -->|"format sum"| DIFF["One line, highlighted and struck"]
 *   CARD -->|"format words"| WORDS["ChangeWords"]
 *   WORDS --> BEFORE["ChangeText: before, or its note"]
 *   WORDS --> AFTER["ChangeText: after"]
 * ```
 */
import type { KitPatch } from "./kitPatches.ts";

/**
 * The words form's two components, in the kit's own plain JavaScript.
 */
const WORDS_FORM =
  `  // #4329 amendment, pending upstream: the words form, plain text of any length.
  // One side: its name, then its text, or the note while there is no text. A side that starts out
  // waiting is held at one height for as long as it is drawn, so the text that arrives moves nothing.
  function ChangeText(props) {
    var id = useId();
    var held = useState(!props.text)[0];
    var box = useState(null);
    var scrolls = useState(false);
    var shown = props.text || props.note;
    var node = box[0];
    (React.useLayoutEffect || React.useEffect)(function () {
      if (!node) return undefined;
      var measure = function () { scrolls[1](node.scrollHeight > node.clientHeight); };
      measure();
      if (typeof ResizeObserver !== 'function') return undefined;
      var watch = new ResizeObserver(measure);
      watch.observe(node);
      return function () { watch.disconnect(); };
    }, [node, shown]);
    return h(
      'div',
      { className: 'nui-change-card__side', 'data-kind': props.side },
      h('div', { id: id, className: 'nui-change-card__side-name text-caption' }, props.name),
      h(
        'div',
        {
          ref: box[1],
          className: 'nui-change-card__words text-small nui-focus-inside',
          'data-held': held ? 'true' : undefined,
          'data-waiting': props.text ? undefined : 'true',
          // Only a text that scrolls is a stop for the keyboard, and then it says which side it is.
          tabIndex: scrolls[0] ? 0 : undefined,
          role: scrolls[0] ? 'group' : undefined,
          'aria-labelledby': scrolls[0] ? id : undefined
        },
        shown
      )
    );
  }

  function ChangeWords(props) {
    var before = plain(props.before) ? str(props.before) : '';
    var after = plain(props.after) ? str(props.after) : '';
    var note = plain(props.beforeNote);
    if (!before && !note && !after) return null;
    return h(
      'div',
      { className: 'nui-change-card__sides' },
      before || note ? h(ChangeText, { side: 'before', name: plain(props.beforeLabel) || 'Before', text: before, note: note }) : null,
      after ? h(ChangeText, { side: 'after', name: plain(props.afterLabel) || 'After', text: after }) : null
    );
  }

`;

/**
 * The words form's props, typed after the status.
 */
const WORDS_TYPES =
  `  /** \`applied\` (success badge), \`proposed\` (the assistant's colors, a \`signal\` Badge, waiting for a decision), \`undone\` (the old line is back, the new one struck) or \`none\` (no badge, #4329 amendment, pending upstream). Default \`'applied'\`. */
  status?: 'applied' | 'proposed' | 'undone' | 'none';
  /** What the card compares (#4329 amendment, pending upstream). \`sum\`: one line of a note, highlighted. \`words\`: plain text of any length, each side under its name, nothing highlighted or struck, and \`result\` ignored; a side taller than six lines scrolls. A words card is about any block, so give it that block's \`icon\`: the default is a calculator. With neither text, \`children\` says what happened ("The sticky moved"). Default \`'sum'\`. */
  format?: 'sum' | 'words';
  /** Words form only: names the old text. Default \`"Before"\`. */
  beforeLabel?: string;
  /** Words form only: names the new text. Default \`"After"\`. */
  afterLabel?: string;
  /**
   * Words form only: said in the old text's place while \`before\` is missing or blank, such as "The
   * old text is on its way". That place keeps one height from then on, whatever arrives, so give
   * each change its own React \`key\`, and give the card a width, which is not held. When the old
   * text turns out to be empty or cannot be read, change the note to say so ("It was empty") and
   * keep it set: without a note the place goes and the card gets shorter.
   */
  beforeNote?: string;
`;

/**
 * The patches that add the words form to the kit's ChangeCard.
 */
export const CHANGE_CARD_PATCHES: readonly KitPatch[] = Object.freeze([
  Object.freeze({
    name: "a change card's words form",
    file: "bundle.js",
    find: "  function ChangeCard(props) {\n",
    replace: `${WORDS_FORM}  function ChangeCard(props) {\n`,
  }),
  Object.freeze({
    name: "a change card keeps the words form's props off the page",
    file: "bundle.js",
    find:
      "  var CHANGE_OWN = set('title icon tone before after result status actions children className style');\n",
    replace:
      "  var CHANGE_OWN = set('title icon tone before after result status actions children className style format beforeLabel afterLabel beforeNote');\n",
  }),
  Object.freeze({
    name: "a change card with no status",
    file: "bundle.js",
    find: "    var status = U.oneOf(props.status, ['applied', 'proposed', 'undone'], 'applied');\n",
    replace:
      "    var status = U.oneOf(props.status, ['applied', 'proposed', 'undone', 'none'], 'applied');\n",
  }),
  Object.freeze({
    name: "a change card with no status draws no badge",
    file: "bundle.js",
    find:
      "        h(NS.Badge, { tone: s.tone, size: 'sm', icon: s.icon || undefined, dot: !s.icon, className: 'nui-change-card__status' }, s.label)\n",
    replace:
      "        s ? h(NS.Badge, { tone: s.tone, size: 'sm', icon: s.icon || undefined, dot: !s.icon, className: 'nui-change-card__status' }, s.label) : null\n",
  }),
  Object.freeze({
    name: "a change card draws its words in place of its lines",
    file: "bundle.js",
    find: "      rows.length ? h('div', { className: 'nui-change-card__diff' }, rows) : null,\n",
    replace:
      "      props.format === 'words' ? h(ChangeWords, { before: props.before, after: props.after, beforeLabel: props.beforeLabel, afterLabel: props.afterLabel, beforeNote: props.beforeNote })\n" +
      "        : rows.length ? h('div', { className: 'nui-change-card__diff' }, rows) : null,\n",
  }),
  Object.freeze({
    name: "a change card's words form typed",
    file: "index.d.ts",
    find:
      "  /** `applied` (success badge), `proposed` (the assistant's colors, a `signal` Badge, waiting for a decision) or `undone` (the old line is back, the new one struck). Default `'applied'`. */\n" +
      "  status?: 'applied' | 'proposed' | 'undone';\n",
    replace: WORDS_TYPES,
  }),
]);
