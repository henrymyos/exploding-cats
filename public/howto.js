'use strict';
// How to play, in a few cards, when a game starts: every game until "Don't show again" (kept per game), and any time from the
// game menu. Only this device sees it and nothing is sent, so the table plays on underneath. Rules are the server's
// (test/howto.test.js checks them); the pictures use client.js's own cards and dice.

const HOWTO_GUARD_MS = 350;  // new buttons ignore taps this long, so a double tap turns one card
const HOWTO_SHIELD_MS = 500; // skipped, it is out of sight at once but still catches taps this long

const howKey = (kind) => `ec_howto_${kind}`;

function howToCards(kind, mode, expansions) {
  const face = (type, name) => `<div class="card" data-type="${type}">${cardFace({ type, name })}</div>`;
  const cat = `<div class="card" data-type="CAT">${cardFace({ type: 'CAT', cat: 'max', name: 'Max' })}</div>`;
  const dice = (list, hits) => `<div class="dice-row">${list.map((v) => dieHtml(v, hits.includes(v) ? 'hit' : '')).join('')}</div>`;
  const bid = (qty, f) => `<span class="how-bid"><b>${qty} ×</b>${dieHtml(f)}</span>`;

  if (kind === 'bluff') return [
    { title: 'Keep your dice', pic: dice([3, 5, 1, 6, 3], []),
      text: 'Everyone starts with five dice and sees only their own. Each time you’re wrong, you lose one. The last cat with dice wins.' },
    { title: 'Bid on the whole table', pic: bid(4, 3),
      text: 'This bid says: all our dice together show at least four 3s. You can’t see the others’ dice, so guess, or bluff.' },
    { title: 'Ones are wild', pic: `${dice([3, 3, 1, 5, 6], [3, 1])}<p>These count as three 3s</p>`,
      text: 'A 1 counts as any number. Only when the bid is on 1s do you count just the real 1s.' },
    { title: 'Bid higher, or call bluff', pic: `<div class="how-row">${bid(4, 3)}<span>→</span>${bid(4, 5)}<span>or</span>${bid(5, 2)}</div>`,
      text: 'On your turn, bid more dice, or the same number of dice with a higher face. If you don’t believe the last bid, press “Call bluff!”' },
    { title: 'Then everyone shows', pic: `<div class="how-row">${bid(4, 3)}<span>?</span></div>${dice([3, 1, 3, 2, 6], [3, 1])}<p>Only three: the bidder loses a die</p>`,
      text: 'If there are enough dice, the one who called loses a die. If there are too few, the bidder does.' },
  ];

  if (kind === 'strays') {
    const role = (r) => `<span class="how-role">${roleLabel(r)}</span>`;
    return [
      { title: 'Find the Strays', pic: `<div class="how-row">${role('stray')}${role('vet')}${role('house')}</div>`,
        text: 'One cat is secretly a Stray, or two with 8 or more players. Everyone else is a House Cat, and one of them is the Vet. Your own role is in the middle of the table.' },
      { title: 'Night', pic: '<span class="how-big">🌙</span>',
        text: 'The Strays pick a cat to chase off. The Vet checks one cat: Stray or House Cat? If you’re neither, just wait. On the first night nobody is chased off.' },
      { title: 'Day: talk, then vote', pic: '<span class="how-big">☀️ 🗳️</span>',
        text: 'Tap a cat to vote it outside, or skip. The most votes goes, and everyone sees its role. If it’s a tie, or as many skip, nobody goes. After 90 seconds, no vote counts as a skip.' },
      { title: 'Who wins', pic: `<div class="how-row">${role('house')}<span>or</span>${role('stray')}</div>`,
        text: 'House Cats win when every Stray is out. The Strays win when there are as many of them left as other cats.' },
    ];
  }

  const cards = [
    { title: 'Be the last cat standing', pic: face('EXPLODE', 'Exploding Kitten'),
      text: 'Exploding Kittens hide in the deck, one fewer than there are players. Draw one without a Defuse and you’re out.' },
    { title: 'Play cards, then draw', pic: '<div class="pile-back"></div>',
      text: 'On your turn, tap a card and press Play. Play as many as you like, or none. Then tap the deck: drawing a card ends your turn.' },
    { title: 'Your Defuse saves you', pic: face('DEFUSE', 'Defuse'),
      text: 'Everyone starts with one. If you draw an Exploding Kitten, it’s used up, and you hide the kitten back in the deck where you like.' },
    { title: 'Get out of drawing', pic: face('SKIP', 'Skip') + face('ATTACK', 'Attack') + face('FUTURE', 'See the Future'),
      text: 'Skip ends your turn without drawing. Attack does too, and the next player takes two turns. See the Future shows you the top three cards.' },
    { title: 'Steal, and say Nope', pic: cat + cat + face('NOPE', 'Nope'),
      text: 'Two of the same cat steal a random card. With three, you name the card you want, if they have it. When another player does something, a Nope cancels it, if you’re quick.' },
  ];
  const extra = [
    [mode === 'party', 'FERAL', 'Feral Cat', 'A Feral Cat matches any cat.'],
    [expansions.includes('imploding'), 'IMPLODE', 'Imploding Kitten', 'An Imploding Kitten can’t be defused: the first to draw it puts it back face up, the next is out.'],
    [expansions.includes('streaking'), 'STREAK', 'Streaking Kitten', 'With a Streaking Kitten in your hand, you can hold an Exploding Kitten and stay in.'],
    [expansions.includes('zombie'), 'ZOMBIE', 'Zombie Kitten', 'A Zombie Kitten saves you and brings a player who’s out back in.'],
  ].filter((x) => x[0]);
  if (extra.length) cards.push({ title: 'New in this deck', pic: extra.map((x) => face(x[1], x[2])).join(''),
    text: `${extra.map((x) => x[3]).join(' ')} Hold any card to read what it does.` });
  return cards;
}

/* ---------------- opening by itself ---------------- */
let howPhase = null; // the last state's: 'lobby', 'playing' or 'finished'; null before the first one
// On every state. Opens when a game starts while we watch, so a reload in the middle of a game doesn't bring it back.
function howToOnState(game) {
  const phase = game ? game.phase : 'lobby', was = howPhase;
  howPhase = phase;
  if (phase !== 'playing') return closeHowTo();
  const kind = game.kind || 'cats';
  if (was && was !== 'playing' && localStorage.getItem(howKey(kind)) !== 'off') openHowTo(game);
  else howToTurn(game);
}
function howToReset() { howPhase = null; closeHowTo(); }

/* ---------------- the window ---------------- */
let howDlg = null;
function closeHowTo() { if (howDlg) howDlg.leave(); }

// Says so when the table needs this player, who may still be reading.
function howToTurn(game) {
  if (!howDlg) return;
  const mine = document.querySelector('.screen.active.my-turn') || !$('hissBar').classList.contains('hidden')
    || (game.pending && game.pending.youMustGive);
  const el = howDlg.querySelector('.how-step');
  const text = `${mine ? 'Your move now' : 'How to play'} · ${howDlg.at + 1} of ${howDlg.cards.length}`;
  if (el.textContent !== text) el.textContent = text;
  el.classList.toggle('now', !!mine);
}

function openHowTo(game) {
  closeHowTo();
  const kind = game.kind || 'cats', key = howKey(kind);
  const dlg = document.createElement('dialog');
  let since = 0, gone = false;
  dlg.className = 'howto';
  dlg.setAttribute('aria-labelledby', 'howTitle');
  dlg.cards = howToCards(kind, game.mode, game.expansions || []);
  dlg.innerHTML =
    '<div class="how-head"><p class="how-step" role="status"></p><button class="btn how-skip" type="button">Skip</button></div>' +
    '<div class="how-pic"></div>' +
    '<div class="how-text" aria-live="polite"><h2 id="howTitle" tabindex="-1"></h2><p></p></div>' +
    `<label class="how-off"><input type="checkbox"${localStorage.getItem(key) === 'off' ? ' checked' : ''}> Don’t show again</label>` +
    '<div class="how-btns"><button class="btn how-back" type="button">Back</button><button class="btn primary how-next" type="button"></button></div>';
  const el = (sel) => dlg.querySelector(sel);
  const show = (at) => {
    dlg.at = at;
    since = performance.now();
    const card = dlg.cards[at];
    el('.how-pic').innerHTML = card.pic;
    el('h2').textContent = card.title;
    el('.how-text p').textContent = card.text;
    el('.how-back').disabled = at === 0;
    el('.how-next').textContent = at === dlg.cards.length - 1 ? 'Got it' : 'Next';
    if (state.game) howToTurn(state.game);
  };
  dlg.leave = () => {
    if (gone) return;
    gone = true;
    howDlg = null;
    dlg.classList.add('gone');
    setTimeout(() => dlg.close(), HOWTO_SHIELD_MS);
  };
  const tap = (fn) => (e) => {
    if (gone || performance.now() - since < HOWTO_GUARD_MS) return e.preventDefault(); // also undoes the checkbox
    return fn(e);
  };
  el('.how-skip').onclick = tap(dlg.leave);
  el('.how-back').onclick = tap(() => show(dlg.at - 1));
  el('.how-next').onclick = tap(() => (dlg.at === dlg.cards.length - 1 ? dlg.leave() : show(dlg.at + 1)));
  el('.how-off input').onclick = tap((e) => localStorage.setItem(key, e.target.checked ? 'off' : 'on'));
  dlg.oncancel = (e) => { e.preventDefault(); dlg.leave(); }; // Escape, or Android's back
  dlg.onclose = () => { dlg.remove(); if (howDlg === dlg) howDlg = null; };
  howDlg = dlg;
  document.body.appendChild(dlg);
  show(0);
  dlg.showModal();
  el('h2').focus();
}
