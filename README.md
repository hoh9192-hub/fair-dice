# Fair Dice

## Desktop app
Double-click `app/fair-dice.html`. It runs offline and the model never sees it.

## SillyTavern extension
1. Copy the folder `extension/fair-dice` to
   `SillyTavern/data/default-user/extensions/fair-dice`
   (replace `default-user` if you use another account).
2. Restart or reload SillyTavern. Open Extensions and find "Fair Dice".
3. For model rolls, use Chat Completion and turn on
   "Enable function calling" in AI Response Configuration.

## Use
- `/rng 1-100`, `/rng 2d6+3`, `/rng visibility=private d20`
- `{{rng}}` rolls the range or dice set in the panel
- The panel has mode, visibility, swipe, tool and automatic roll settings

## Visibility
- You and the AI: card in chat, AI gets the result
- Secret: hidden on screen (still in chat files, the console and the log)
- Private: your own rolls stay out of the prompt. Model and automatic
  rolls still reach the AI, and `{{rng}}` always does.

## Test checklist
1. `/rng d20` shows a card.
2. Ask the model to "use fair_roll for a d20 check, at least 12".
   A new log entry marked `model` should appear. No entry means no real roll.
3. Swipe that reply. A repeated roll should be marked `reused`.
4. Try secret and private modes.
5. Run the fairness test.

## Limits
- Not yet run in SillyTavern or Multihog.
- Swipe reuse for model rolls relies on the model numbering `sequence`
  as instructed. Changing the dice gives a new roll.
- Disable other dice tools while testing so the model uses this one.
- Multihog: try the same install under its data folder. It may differ
  from SillyTavern, so treat it as untested.

## If something breaks
Press F12, open Console, and copy any red errors mentioning fair-dice.
