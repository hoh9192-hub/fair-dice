import { parseSpec, rollSpec } from './rng.js';

const KEY = 'fairDice';
const DEFAULTS = {
    mode: 'range', min: 1, max: 100, dice: '1d20',
    visibility: 'both', keep: true, tool: true, auto: false, log: [],
};
const ctx = () => SillyTavern.getContext();
let pendingCards = [];

function settings() {
    const all = ctx().extensionSettings;
    all[KEY] = Object.assign({}, structuredClone(DEFAULTS), all[KEY]);
    return all[KEY];
}
const save = () => ctx().saveSettingsDebounced();
const clean = (t) => String(t ?? '').replace(/[<>{}*`[\]|]/g, '').slice(0, 80);
const panelSpec = () => {
    const s = settings();
    return s.mode === 'dice' ? s.dice : `${s.min} ${s.max}`;
};

function turnKey() {
    const chat = ctx().chat;
    for (let i = chat.length - 1; i >= 0; i--) {
        if (chat[i].is_user && !chat[i].extra?.fairdice) {
            return `${i}|${chat[i].send_date}`;
        }
    }
    return 'start';
}

// slot: null for a fresh roll, or a name whose result survives swipes
function makeRoll({ notation, by, reason = '', compare = 'none', target, slot = null }) {
    const spec = parseSpec(notation);
    if (!['none', 'at_least', 'at_most'].includes(compare)) throw new Error('Bad compare');
    if (compare !== 'none' && !Number.isFinite(Number(target))) {
        throw new Error('A target is required for this check');
    }
    let result;
    let reused = false;
    if (slot && settings().keep) {
        const meta = ctx().chatMetadata;
        meta[KEY] ??= {};
        const key = `${turnKey()}|${spec.label}|${slot}`;
        reused = Boolean(meta[KEY][key]);
        meta[KEY][key] ??= rollSpec(spec);
        result = meta[KEY][key];
        ctx().saveMetadata();
    } else {
        result = rollSpec(spec);
    }
    const roll = {
        id: crypto.randomUUID().slice(0, 8), time: new Date().toLocaleString(),
        spec: spec.label, total: result.total, parts: result.parts,
        by, reason: clean(reason), reused, visibility: settings().visibility,
    };
    if (compare !== 'none') {
        const t = Number(target);
        const ok = compare === 'at_least' ? roll.total >= t : roll.total <= t;
        roll.check = `${compare.replace('_', ' ')} ${t}: ${ok ? 'SUCCESS' : 'FAILURE'}`;
    }
    settings().log = [roll, ...settings().log].slice(0, 200);
    save();
    renderLog();
    return roll;
}

const describe = (r) =>
    `\u{1F3B2} ${r.reason ? r.reason + ': ' : ''}${r.spec} = ${r.total}` +
    `${r.parts.length > 1 ? ` (${r.parts.join(', ')})` : ''}` +
    `${r.check ? `, ${r.check}` : ''} [id ${r.id}]`;

// aiSees false = system message, which is left out of the prompt
async function postCard(roll, aiSees) {
    const c = ctx();
    const message = {
        name: 'Fair Dice', is_user: aiSees, is_system: !aiSees,
        send_date: new Date().toISOString(), mes: describe(roll),
        extra: { fairdice: { id: roll.id, secret: roll.visibility === 'secret' } },
    };
    c.chat.push(message);
    c.addOneMessage(message);
    applyHiding();
    await c.saveChat();
}

async function playerRoll(notation, visibility, reason) {
    const roll = makeRoll({ notation, by: 'player', reason });
    if (visibility) roll.visibility = visibility;
    save();
    renderLog();
    await postCard(roll, roll.visibility !== 'private');
    return roll;
}

function applyHiding() {
    const chat = ctx().chat;
    const secretMode = settings().visibility === 'secret';
    document.querySelectorAll('#chat .mes').forEach((el) => {
        const extra = chat[Number(el.getAttribute('mesid'))]?.extra;
        const toolMsg = extra?.tool_invocations?.some((t) => t.name === 'fair_roll');
        el.classList.toggle('fairdice-hidden',
            Boolean(extra?.fairdice?.secret || (secretMode && toolMsg)));
    });
}

async function flushCards() {
    const cards = pendingCards;
    pendingCards = [];
    for (const roll of cards) await postCard(roll, false);
    applyHiding();
}

// Automatic roll: added to the outgoing prompt only
globalThis.fairDiceInterceptor = async function (chat, _size, _abort, type) {
    if (!settings().auto || type === 'quiet') return;
    const roll = makeRoll({
        notation: panelSpec(), by: 'auto', reason: 'Turn roll', slot: 'auto',
    });
    chat.push({
        name: 'Fair Dice', is_user: true, is_system: false,
        send_date: Date.now(), mes: describe(roll), extra: {},
    });
    if (!roll.reused && roll.visibility !== 'secret') pendingCards.push(roll);
};

function registerTool() {
    const c = ctx();
    c.unregisterFunctionTool?.('fair_roll');
    c.registerFunctionTool?.({
        name: 'fair_roll',
        displayName: 'Fair Dice',
        description: 'Roll real random dice. Use for every uncertain outcome. ' +
            'Never invent a roll. Decide compare and target before calling.',
        parameters: {
            type: 'object',
            properties: {
                notation: { type: 'string', description: 'e.g. 1d20+3 or 1-100' },
                reason: { type: 'string', description: 'Short name of the check' },
                compare: { type: 'string', enum: ['none', 'at_least', 'at_most'] },
                target: { type: 'number', description: 'Needed unless compare is none' },
                sequence: {
                    type: 'integer',
                    description: '1 for the first roll of these dice in this turn, ' +
                        '2 for the second, and so on',
                },
            },
            required: ['notation', 'reason', 'compare', 'sequence'],
        },
        action: async ({ notation, reason, compare, target, sequence }) => {
            try {
                const roll = makeRoll({
                    notation, reason, compare, target, by: 'model',
                    slot: `tool${Number(sequence) || 1}`,
                });
                if (roll.visibility !== 'secret') pendingCards.push(roll);
                return describe(roll);
            } catch (error) {
                return `Roll failed, no number was generated: ${error.message}`;
            }
        },
        shouldRegister: () => settings().tool,
    });
}

function registerCommandAndMacro() {
    const c = ctx();
    const { SlashCommandParser, SlashCommand, SlashCommandArgument,
        SlashCommandNamedArgument, ARGUMENT_TYPE } = c;
    SlashCommandParser.addCommandObject(SlashCommand.fromProps({
        name: 'rng',
        helpString: 'Roll a range or dice. Examples: /rng 1-100, ' +
            '/rng 2d6+3, /rng visibility=private d20',
        namedArgumentList: [SlashCommandNamedArgument.fromProps({
            name: 'visibility', description: 'both, secret or private',
            typeList: [ARGUMENT_TYPE.STRING], enumList: ['both', 'secret', 'private'],
        })],
        unnamedArgumentList: [SlashCommandArgument.fromProps({
            description: 'range or dice', typeList: [ARGUMENT_TYPE.STRING],
        })],
        callback: async (args, value) => {
            try {
                const roll = await playerRoll(
                    String(value || panelSpec()), args.visibility);
                return String(roll.total);
            } catch (error) {
                toastr.error(error.message, 'Fair Dice');
                return '';
            }
        },
    }));

    // {{rng}} uses the panel's range or dice
    const handler = () => {
        const roll = makeRoll({ notation: panelSpec(), by: 'macro', slot: 'macro' });
        return String(roll.total);
    };
    if (c.macros?.register) {
        c.macros.register('rng', { handler, description: 'Fair Dice roll' });
    } else {
        c.registerMacro('rng', handler);
    }
}

function renderLog() {
    const box = document.getElementById('fd_log');
    if (!box) return;
    box.replaceChildren(...settings().log.map((r) => {
        const text = `${r.time} | ${r.by}${r.reused ? ' (reused)' : ''} | ${describe(r)}`;
        const row = document.createElement(r.visibility === 'secret' ? 'details' : 'div');
        if (r.visibility === 'secret') {
            const summary = document.createElement('summary');
            summary.textContent = `${r.time} | secret roll (open to reveal)`;
            const body = document.createElement('div');
            body.textContent = text;
            row.append(summary, body);
        } else {
            row.textContent = text;
        }
        return row;
    }));
}

function fairnessTest() {
    const spec = parseSpec(panelSpec());
    const low = spec.type === 'range' ? spec.min : 1;
    const high = spec.type === 'range' ? spec.max : spec.sides;
    if (high - low >= 100) return 'Pick 100 or fewer possible values.';
    const counts = new Array(high - low + 1).fill(0);
    const die = parseSpec(`${low} ${high}`);
    for (let i = 0; i < 100000; i++) counts[rollSpec(die).total - low]++;
    return `Expected about ${Math.round(100000 / counts.length)} each:\n` +
        counts.map((n, i) => `${i + low}: ${n}`).join('\n');
}

function buildPanel() {
    const html = `
<div class="inline-drawer">
  <div class="inline-drawer-toggle inline-drawer-header">
    <b>Fair Dice</b>
    <div class="inline-drawer-icon fa-solid fa-circle-chevron-down down"></div>
  </div>
  <div class="inline-drawer-content">
    <label>Mode <select id="fd_mode" class="text_pole">
      <option value="range">Plain range</option>
      <option value="dice">Dice notation</option></select></label>
    <label class="fd_range">Min <input id="fd_min" type="number" class="text_pole"></label>
    <label class="fd_range">Max <input id="fd_max" type="number" class="text_pole"></label>
    <label class="fd_dice">Dice <input id="fd_dice" class="text_pole"></label>
    <label>Visibility <select id="fd_visibility" class="text_pole">
      <option value="both">You and the AI</option>
      <option value="secret">Secret (hidden on screen)</option>
      <option value="private">Private from AI (your rolls)</option></select></label>
    <label><input id="fd_keep" type="checkbox"> Keep numbers on swipe</label>
    <label><input id="fd_tool" type="checkbox"> Let the model roll (function tool)</label>
    <label><input id="fd_auto" type="checkbox"> Automatic roll every turn</label>
    <button id="fd_roll" class="menu_button">Roll</button>
    <button id="fd_test" class="menu_button">Fairness test</button>
    <button id="fd_clear" class="menu_button">Clear log</button>
    <pre id="fd_out"></pre>
    <div id="fd_log"></div>
  </div>
</div>`;
    document.getElementById('extensions_settings2').insertAdjacentHTML('beforeend', html);
    const el = (id) => document.getElementById(`fd_${id}`);
    const showMode = () => {
        const dice = settings().mode === 'dice';
        document.querySelectorAll('.fd_range').forEach((n) => { n.hidden = dice; });
        document.querySelectorAll('.fd_dice').forEach((n) => { n.hidden = !dice; });
    };
    for (const id of ['mode', 'min', 'max', 'dice', 'visibility', 'keep', 'tool', 'auto']) {
        const input = el(id);
        const prop = input.type === 'checkbox' ? 'checked' : 'value';
        input[prop] = settings()[id];
        input.addEventListener('change', () => {
            settings()[id] = input.type === 'number' ? Number(input.value) : input[prop];
            save();
            showMode();
            applyHiding();
        });
    }
    const guard = (fn) => async () => {
        try { await fn(); } catch (error) { el('out').textContent = error.message; }
    };
    el('roll').addEventListener('click', guard(async () => {
        const r = await playerRoll(panelSpec());
        el('out').textContent = r.visibility === 'secret' ? 'Secret roll made.' : describe(r);
    }));
    el('test').addEventListener('click', guard(() => {
        el('out').textContent = fairnessTest();
    }));
    el('clear').addEventListener('click', () => {
        settings().log = [];
        save();
        renderLog();
    });
    showMode();
    renderLog();
}

jQuery(() => {
    buildPanel();
    registerCommandAndMacro();
    registerTool();
    const { eventSource, event_types } = ctx();
    const later = () => setTimeout(flushCards, 500);
    eventSource.on(event_types.GENERATION_ENDED, later);
    eventSource.on(event_types.GENERATION_STOPPED, later);
    eventSource.on(event_types.CHAT_CHANGED, () => {
        pendingCards = [];
        setTimeout(applyHiding, 500);
    });
    eventSource.on(event_types.CHARACTER_MESSAGE_RENDERED, () => applyHiding());
});
