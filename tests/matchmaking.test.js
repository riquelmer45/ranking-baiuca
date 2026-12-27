import test from 'node:test';
import assert from 'node:assert/strict';
import { allows, divisions, draftOptions, draw, formations, outcome, swap, teamStrength } from '../src/utils/matchmaking.js';

const ids = [...'ABCDEFGHIJ'];
const players = ids.map(id => ({ id, name: id, rating: 1000 }));
const rules = [
    { first: 'A', second: 'B', together: true },
    { first: 'A', second: 'C', together: false },
];

test('divisões para todos os formatos e regras incompatíveis', () => {
    assert.deepEqual([5,6,7,8,10].map(n => divisions(ids.slice(0,n), []).length), [0,20,0,70,252]);
    assert.equal(divisions(ids, [...rules, {first:'B', second:'C', together:true}]).length, 0);
    assert.equal(draw([], null), null);
});

test('número ímpar deixa um jogador de fora e respeita as regras de quem joga', () => {
    assert.deepEqual([5,6,7,8,9,10,11,12].map(n => formations([...'ABCDEFGHIJKL'].slice(0,n), []).length), [0,1,7,1,9,1,11,0]);
    assert.equal(formations(ids.slice(0,6), [])[0].out, null);
    for (const { out, choices } of formations(ids.slice(0,7), rules)) {
        for (const split of choices) {
            assert.deepEqual(split.map(t => t.length), [3,3]);
            assert.deepEqual([...split.flat(), out].sort(), ids.slice(0,7));
            assert.ok(allows(split, rules.filter(r => r.first !== out && r.second !== out)));
        }
    }
    // Regras contraditórias entre A, B e C: só dá para jogar sem um dos três.
    const clash = [...rules, { first: 'B', second: 'C', together: true }];
    assert.deepEqual(formations(ids.slice(0,7), clash).map(f => f.out), ['A','B','C']);
});

test('o draft sempre permite terminar, sem violar regras ou repetir escolhas', () => {
    const choices = divisions(ids.slice(0,6), rules);
    function visit(picks) {
        if (picks.length === 6) {
            assert.equal(new Set(picks).size, 6);
            assert.ok(allows([picks.filter((_,i) => i%2===0), picks.filter((_,i) => i%2===1)], rules));
            return;
        }
        const available = draftOptions(choices, picks);
        assert.ok(available.size);
        for (const id of available) visit([...picks,id]);
    }
    visit([]);
});

test('trocas, inversões e repetição continuam sujeitas às regras', () => {
    const split = [['A','B','D'],['C','E','F']];
    assert.ok(allows([...split].reverse(), rules));
    assert.ok(!allows(swap(split,'B','E'),rules));
    assert.ok(allows(swap(split,'D','E'),rules));
    assert.deepEqual(draw([split]),split);
    assert.deepEqual(draw([split]),split);
});

test('o sorteio minimiza a diferença ajustada sem alterar os pontos reais', () => {
    const history = Array.from({length:12},(_,timestamp)=>({timestamp,winners:['A','B'],losers:['C','D']}));
    const strength = teamStrength(players, history);
    assert.equal(strength(['A','B']), 1064);
    assert.equal(strength(['C','D']), 936);
    const pool = divisions(ids, rules);
    const gap = ([a,b]) => Math.abs(strength(a)-strength(b));
    assert.equal(gap(draw(pool,strength)), Math.min(...pool.map(gap)));
    assert.deepEqual(outcome(players.slice(0,5),players.slice(5)), {chance:0.5,points:23});
    assert.equal(outcome([{rating:1200}],[{rating:1000}]).points,21);
    assert.equal(outcome([{rating:1000}],[{rating:1200}]).points,24);
});
