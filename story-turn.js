import { auditText, checkInstructions, checkVerdict, turnDice } from './scene-check.js';

const floorOutcomeRule = '行动或交锋成功，正文须写成本楼目标已达成；失败则目标未达成，不能换人或换方法达成同一目标。同楼事件和人物反应不得以拦截、补救或反转抵消成败。重生成沿用裁定，续写承接已写事实；挽回须等玩家下一条消息再判。其余剧情、人物反应、篇幅、文风与格式均依主预设。';
const hideCheckDetails = '正文用剧情体现成败，不展示骰点、阈值或判定行。';

// In an exponential race the smallest clock wins with probability w_i / sum(w).
// Scaling a clock by 1/factor implements the new weight using the same random draw.
export function storyPool(rows, prefix, random) {
    const items = rows.filter(r => r.enabled && r.weight > 0 && r.name.trim()).map((r, i) => ({
        code:prefix + (i + 1), id:r.id, name:r.name, note:r.note, weight:r.weight,
    }));
    const ranks = [];
    for (const row of items) {
        const u = Math.max(Number.EPSILON, 1 - random());
        const clock = -Math.log(u) / row.weight;
        for (const [sign, factor] of [['+', 2], ['', 1], ['-', 0.5]]) {
            ranks.push({ code:sign + row.code, score:clock / factor });
        }
    }
    return { items, order:ranks.sort((a,b) => a.score - b.score).map(r=>r.code) };
}


function describe(pool, omittedNotes, judge) {
    const rank = new Map(pool.order.map((code, i) => [code, i + 1]));
    return pool.items.map(row => {
        const note = row.note && !omittedNotes?.has(row.note) ? '（' + row.note + '）' : '';
        return row.code + '=' + row.name + note + (judge ? '' : '[' + ['+', '', '-'].map(s => rank.get(s + row.code)).join('/') + ']');
    }).join(' ');
}

const sceneRules = '按人设与当前情境判断本楼需检定的独立事件：闲聊/既定事实略过不耗骰；行、战分别定本楼实际尝试的动作和对象，不把动机或后续结果算作目标。有多件需判定的事时，按剧情顺序逐条列出并顺次对应固定骰点，不得改变顺序。行动看任务门槛及专长工具，交锋按目标比较双方能力、状态和实际人数，无数值用已知表现，依据不足暂缓。';

export function judgePrompt(turn, omittedNotes) {
    const count = turnDice(turn).length || 1;
    const checkLimit = count > 1
        ? '本楼共有 ' + count + ' 个固定顺序骰点，最多按剧情顺序列出 ' + count + ' 条行或战（可混合，扩展依次按顺序结算，不得改变顺序，多余骰点丢弃，超出可暂缓）。'
        : '行与战最多选一种。';
    const lines = [
        '【公平骰·独立裁判】' + sceneRules,
        '你只选条件，扩展负责掷骰和计算。只输出适用的记录，每条单独一行，星号原样保留。格式如下：',
        '行|难度|临场|*|目标：动作及对象，依据：事实',
        '战|世界|强弱|临场|对手人数|*|目标：动作及对象，依据：事实',
        '无需判定用「略|事实」，缺关键依据用「缓|事实」。' + checkLimit + '事实只写一句。',
        '难度选很容易/容易/一般/困难/极难/客观不可能；世界选现实/一般/严格阶位；强弱选明显劣势/劣势/相当/优势/明显优势；临场选不利/中性/有利；人数填整数。',
    ];
    if (turn.events.items.length) lines.push('自然转场可用 事|调整|*|事实。候选：' + describe(turn.events, omittedNotes, true));
    if (turn.reactions.items.length) lines.push('NPC有未决选择可用 人|调整|*|事实。候选：' + describe(turn.reactions, omittedNotes, true));
    if (turn.events.items.length || turn.reactions.items.length) lines.push('调整填0或用空格分隔的+编号/-编号/!编号（加倍/减半/排除）。');
    return lines.join('\n');
}

export function storyPrompt(turn, omittedNotes) {
    if (turn.verdict?.length) {
        const verdict = '【公平骰·本楼裁定】' + turn.verdict.join(' ');
        if (!auditText(turn.verdict)) return verdict + ' 依主预设写故事。';
        return verdict + ' ' + floorOutcomeRule + hideCheckDetails;
    }
    const dice = turnDice(turn);
    const lines = [
        '【公平骰】' + sceneRules, checkInstructions(dice),
    ];
    if (turn.events.items.length) lines.push('事：自然转场按时地、未完事务。' + describe(turn.events, omittedNotes, false));
    if (turn.reactions.items.length) lines.push('人：未决NPC选择按动机、关系和代价。' + describe(turn.reactions, omittedNotes, false));
    if (turn.events.items.length || turn.reactions.items.length) {
        lines.push('每项取[合适/平常/不合适]名次，各组选名次最小者；事或人|调整|选中编号(全排除填0)|事实。调整写+编号/-编号/!编号（加倍/减半/排除），其余原权重，空填0。');
    }
    const multiHint = dice.length > 1 ? '多件需判定的行/战按顺序各写一条（依次对应#1、#2…），各条用；分隔。' : '';
    lines.push('行|难度|不利/中性/有利|阈值%成或败|目标：动作及对象，依据：事实；战|世界|强弱|临场|对手人数|阈值%成或败|目标：动作及对象，依据：事实；略或缓|事实。' + multiHint + '只填适用项，依据一句。');
    lines.push(floorOutcomeRule + hideCheckDetails + '在回复末尾附隐藏记录 <!--FD-' + turn.token + ' 裁定行 -->。');
    return lines.join('\n');
}

function poolVerdict(pool, fields, resolveLocally) {
    const [kind, changes, pick, fact] = fields;
    if (!pool.items.length || fields.length !== 4) return null;
    const factors = new Map(pool.items.map(item => [item.code, '']));
    const seen = new Set();
    for (const change of changes === '0' ? [] : changes.split(/\s+/)) {
        const code = change.slice(1), sign = change[0];
        if (!'+-!'.includes(sign) || !factors.has(code) || seen.has(code)) return null;
        seen.add(code);
        factors.set(code, sign);
    }
    const eligible = new Map();
    const adjusted = [];
    for (const item of pool.items) {
        const sign = factors.get(item.code);
        if (sign !== '!') eligible.set(sign + item.code, item);
        if (sign) adjusted.push(item.name + ({'+':'×2','-':'×0.5','!':'排除'})[sign]);
    }
    const chosen = eligible.get(pool.order.find(ticket => eligible.has(ticket)));
    if (!(resolveLocally && pick === '*') && pick !== (chosen?.code ?? '0')) return null;
    return (kind === '事' ? '事件' : 'NPC 反应') + ' · ' + fact + '。' + (chosen?.name ?? '全部排除，跳过') + '。' + (adjusted.join('、') || '沿用基础权重') + '。';
}

export function confirmVerdict(turn, record, resolveLocally = false) {
    if (!record || record.length > 3600) return null;
    const rows = record.split(/[；;\n]+/).map(row => row.trim()).filter(Boolean);
    const dice = turnDice(turn);
    const maxRows = Math.max(4, dice.length + 3);
    if (!rows.length || rows.length > maxRows) return null;
    const used = new Set(), summaries = [];
    let checkIndex = 0;
    for (const row of rows) {
        const fields = row.split(/[|｜]/).map(s => s.trim());
        const kind = fields[0];
        const fact = fields.at(-1).replace(/[。.!！]+$/u, '').trim();
        if (!fact || fact.length > 140 || /[<>]|风险[：:]|(?:成功|失败)(?:则|的话会|后将)/u.test(fact)) return null;
        fields[fields.length - 1] = fact;
        let summary;
        const checkHead = /^(行|战)(?:#(\d+))?$/.exec(kind);
        if (checkHead) {
            if (checkIndex >= dice.length) return null;
            if (checkHead[2] && Number(checkHead[2]) !== checkIndex + 1) return null;
            fields[0] = checkHead[1];
            summary = checkVerdict(fields, dice[checkIndex], resolveLocally, dice.length > 1 ? checkIndex + 1 : 0);
            checkIndex++;
        } else {
            if (used.has(kind)) return null;
            used.add(kind);
            if (kind === '事' || kind === '人') summary = poolVerdict(kind === '事' ? turn.events : turn.reactions, fields, resolveLocally);
            if (fields.length === 2 && (kind === '缓' || (kind === '略' && rows.length === 1))) {
                summary = (kind === '略' ? '本轮无需判定' : '暂缓判定') + ' · ' + fact + '。';
            }
        }
        if (!summary) return null;
        summaries.push(summary);
    }
    return summaries;
}

export function readRecord(text, token) {
    if (typeof text !== 'string' || !token) return null;
    const marker = '<!--FD-' + token;
    const start = text.indexOf(marker);
    if (start < 0 || !/\s/.test(text.charAt(start + marker.length))) return null;
    const end = text.indexOf('-->', start + marker.length);
    if (end < 0 || text.slice(start + marker.length, end).includes('<!--')) return null;
    const before = text.slice(0, start);
    const after = text.slice(end + 3).replace(/^[ \t]*\r?\n/, '');
    return {body:before + after, record:text.slice(start + marker.length, end).trim()};
}

// A wrong reported threshold can still be audited if the actual check conditions are complete.
export function disputedCheck(turn, record) {
    if (typeof record !== 'string' || record.length > 3600) return '';
    const dice = turnDice(turn);
    const checks = record.split(/[；;\n]+/).map(row => row.trim().split(/[|｜]/).map(s => s.trim()))
        .filter(fields => /^(行|战)(?:#\d+)?$/.test(fields[0]));
    if (!checks.length || checks.length > dice.length) return '';
    if (checks.some(fields => fields.length !== (fields[0].startsWith('战') ? 7 : 5))) return '';
    if (confirmVerdict(turn, checks.map(fields => fields.join('|')).join('；'))) return '';
    const unresolved = checks.map(fields => {
        const copy = [...fields];
        copy[0] = copy[0][0];
        copy[copy.length - 2] = '*';
        return copy.join('|');
    }).join('；');
    const calculated = confirmVerdict(turn, unresolved, true);
    const summary = calculated && auditText(calculated);
    return summary ? '按模型所报条件复核：' + summary + ' 模型原裁定未确认。' : '';
}
