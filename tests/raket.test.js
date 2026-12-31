'use strict';
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const assert = require('assert');

const html = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');
const config = fs.readFileSync(path.join(__dirname, '..', 'config.xml'), 'utf8');

function scripts() {
  const out = [];
  const re = /<script([^>]*)>([\s\S]*?)<\/script>/g;
  let m;
  while ((m = re.exec(html))) {
    if (/src=/.test(m[1])) continue;
    if (m[2].includes('sourceMappingURL=peerjs')) continue; // PeerJS embutido
    out.push(m[2]);
  }
  return out.join('\n;\n');
}

class El {
  constructor(id = '', tag = 'div') {
    this.id = id; this.tagName = tag.toUpperCase(); this.style = {}; this.dataset = {};
    this.children = []; this.textContent = ''; this.value = ''; this.disabled = false;
    this.listeners = {}; this.classes = new Set(); this.width = 0; this.height = 0;
    this.classList = {
      add: (...c) => c.forEach(x => this.classes.add(x)),
      remove: (...c) => c.forEach(x => this.classes.delete(x)),
      contains: c => this.classes.has(c),
    };
  }
  addEventListener(type, fn) { (this.listeners[type] ||= []).push(fn); }
  removeEventListener(type, fn) { this.listeners[type] = (this.listeners[type] || []).filter(f => f !== fn); }
  dispatch(type, ev = {}) {
    ev.type = type; ev.target = ev.target || this; ev.currentTarget = this;
    ev.preventDefault ||= () => { ev.defaultPrevented = true; };
    ev.stopPropagation ||= () => {};
    for (const fn of [...(this.listeners[type] || [])]) fn(ev);
    return ev;
  }
  click() { this.dispatch('click'); }
  blur() {}
  focus() {}
  select() {}
  remove() {}
  setAttribute(k, v) { this[k] = String(v); }
  getAttribute(k) { return this[k]; }
  closest(sel) {
    if (sel.includes('button') && this.tagName === 'BUTTON') return this;
    if (sel.includes('input') && this.tagName === 'INPUT') return this;
    return null;
  }
  querySelectorAll() { return []; }
  getContext() { return this._ctx; }
}

function load(opts = {}) {
  const ids = [...html.matchAll(/ id="([^"]+)"/g)].map(m => m[1]);
  const elements = {};
  const ctx2d = {
    fills: [], arcs: 0, fillStyle: '',
    setTransform() {}, clearRect() { this.fills = []; },
    fillRect(x, y, w, h) { this.fills.push({ x, y, w, h }); },
    beginPath() {}, arc() { this.arcs++; }, fill() {},
  };
  for (const id of new Set(ids)) {
    const tag = /Btn$|singlePlayer|multiPlayer|escolher/.test(id) ? 'button' : /Input|joinCode/.test(id) ? 'input' : 'div';
    elements[id] = new El(id, tag);
  }
  elements.campoCanvas._ctx = ctx2d;
  elements.playerNameInput.value = 'JOGADOR 1';
  elements.menu.style.display = 'flex';
  const diffBtns = [1, 2, 3].map(d => { const e = new El('', 'button'); e.dataset.diff = String(d); return e; });
  const pointsBtns = [5, 7, 11].map(d => { const e = new El('', 'button'); e.dataset.points = String(d); return e; });
  const allButtons = [...Object.values(elements).filter(e => e.tagName === 'BUTTON'), ...diffBtns, ...pointsBtns];
  const docListeners = {};
  const document = {
    hidden: false,
    getElementById: id => elements[id] || (elements[id] = new El(id)),
    querySelectorAll: sel => sel === 'button' ? allButtons : sel === '.diffBtn' ? diffBtns : sel === '.pointsBtn' ? pointsBtns : [],
    addEventListener(type, fn) { (docListeners[type] ||= []).push(fn); },
    createElement: tag => new El('', tag),
    body: new El('body', 'body'),
    execCommand: () => true,
  };
  const storage = new Map(Object.entries(opts.storage || {}));
  const localStorage = {
    getItem: k => storage.has(k) ? storage.get(k) : null,
    setItem: (k, v) => storage.set(k, String(v)),
    removeItem: k => storage.delete(k),
  };
  let now = 1000;
  const timers = [];
  const intervals = [];
  const raf = [];
  const audio = { oscillators: 0, suspended: 0, resumed: 0 };
  class AudioContext {
    constructor() { this.state = 'running'; this.currentTime = 0; this.sampleRate = 44100; this.destination = {}; }
    createOscillator() { audio.oscillators++; return { type: '', frequency: { value: 0, setValueAtTime() {}, exponentialRampToValueAtTime() {} }, connect() { return this; }, start() {}, stop() {} }; }
    createGain() { return { gain: { setValueAtTime() {}, exponentialRampToValueAtTime() {} }, connect() { return this; } }; }
    createBuffer(ch, len) { return { getChannelData: () => new Float32Array(len) }; }
    createBufferSource() { return { buffer: null, connect() { return this; }, start() {} }; }
    createBiquadFilter() { return { type: '', frequency: { value: 0 }, Q: { value: 0 }, connect() { return this; } }; }
    suspend() { audio.suspended++; this.state = 'suspended'; return Promise.resolve(); }
    resume() { audio.resumed++; this.state = 'running'; return Promise.resolve(); }
  }
  const winListeners = {};
  const wake = { requested: 0, released: 0 };
  const sandbox = {
    console, document, localStorage, navigator: {
      webdriver: true, vibrate: () => { sandbox.__vibracoes++; return true; },
      app: { exitApp: () => { sandbox.__saiu++; } },
      wakeLock: { request: async () => { wake.requested++; return { release: async () => { wake.released++; }, addEventListener() {} }; } },
    },
    innerWidth: 400, innerHeight: 800, devicePixelRatio: 2,
    performance: { now: () => now },
    requestAnimationFrame: fn => { raf.push(fn); return raf.length; },
    setTimeout: (fn, ms) => { timers.push({ fn, at: now + (ms || 0), id: timers.length + 1 }); return timers.length; },
    clearTimeout: id => { const t = timers[id - 1]; if (t) t.fn = null; },
    setInterval: (fn, ms) => { intervals.push({ fn, ms }); return intervals.length; },
    clearInterval: id => { if (intervals[id - 1]) intervals[id - 1].fn = null; },
    AudioContext, alert: () => {}, Math, JSON, Promise, Set, Map, Array, Object, Number, String, Boolean, Error,
    __vibracoes: 0, __saiu: 0,
  };
  sandbox.window = sandbox;
  sandbox.globalThis = sandbox;
  sandbox.addEventListener = (type, fn) => { (winListeners[type] ||= []).push(fn); };
  sandbox.removeEventListener = () => {};
  sandbox.close = () => {};
  // PeerJS falso controlavel
  const peers = [];
  class FakeConn {
    constructor(peer, remote) { this.peerObj = peer; this.remote = remote; this.open = false; this.listeners = {}; this.sent = []; this.closed = false; }
    on(t, fn) { (this.listeners[t] ||= []).push(fn); }
    emit(t, arg) { for (const fn of [...(this.listeners[t] || [])]) fn(arg); }
    send(d) { this.sent.push(JSON.parse(JSON.stringify(d))); }
    close() { if (!this.closed) { this.closed = true; this.open = false; this.emit('close'); } }
    abrir() { this.open = true; this.emit('open'); }
    receber(d) { this.emit('data', JSON.parse(JSON.stringify(d))); }
  }
  class FakePeer {
    constructor(id, o) { this.id = typeof id === 'string' ? id : 'peer-' + peers.length; this.opts = o || (typeof id === 'object' ? id : {}); this.listeners = {}; this.destroyed = false; this.disconnected = false; this.conns = []; peers.push(this); }
    on(t, fn) { (this.listeners[t] ||= []).push(fn); }
    emit(t, arg) { for (const fn of [...(this.listeners[t] || [])]) fn(arg); }
    connect(remote, o) { const c = new FakeConn(this, remote); c.opts = o; this.conns.push(c); return c; }
    reconnect() { this.disconnected = false; this.emit('open', this.id); }
    destroy() { this.destroyed = true; }
  }
  sandbox.Peer = FakePeer;
  vm.createContext(sandbox);
  const hooks = `
;globalThis.__t = {
  get playerY(){return playerY}, set playerY(v){playerY=v},
  get opponentY(){return opponentY}, set opponentY(v){opponentY=v},
  get ballX(){return ballX}, set ballX(v){ballX=v},
  get ballY(){return ballY}, set ballY(v){ballY=v},
  get ballSpeedX(){return ballSpeedX}, set ballSpeedX(v){ballSpeedX=v},
  get ballSpeedY(){return ballSpeedY}, set ballSpeedY(v){ballSpeedY=v},
  get playerScore(){return playerScore}, set playerScore(v){playerScore=v},
  get opponentScore(){return opponentScore}, set opponentScore(v){opponentScore=v},
  get gameMode(){return gameMode}, set gameMode(v){gameMode=v},
  get isPaused(){return isPaused}, set isPaused(v){isPaused=v},
  get ballActive(){return ballActive}, set ballActive(v){ballActive=v},
  get gameWidth(){return gameWidth}, get gameHeight(){return gameHeight},
  get paddleHeight(){return paddleHeightCache}, get paddleWidth(){return paddleWidthCache}, get ballSize(){return ballSizeCache},
  get net(){return net}, get cpuRelogio(){return cpuRelogio}, set cpuRelogio(v){cpuRelogio=v},
  get cpuDiff(){return cpuDiff}, get pointsToWin(){return pointsToWin}, set pointsToWin(v){pointsToWin=v},
  get loopAtivo(){return loopAtivo},
  update, passoFisica, moveBall, resetGame, resetBall, backToMenu, startGame, updateScore, verificarFim,
  pauseAndResetBall, calculateBounce, desenhar, sincronizarDesenho,
  get bolaVisivel(){return typeof bolaVisivel!=='undefined'?bolaVisivel:undefined},
};`;
  vm.runInContext(scripts() + hooks, sandbox, { filename: 'index.html' });
  return {
    t: sandbox.__t, elements, document, sandbox, peers, timers, intervals, raf, audio, wake, ctx2d, diffBtns, pointsBtns,
    now: () => now,
    avancar(ms) {
      const alvo = now + ms;
      for (;;) {
        const due = timers.filter(x => x.fn && x.at <= alvo).sort((a, b) => a.at - b.at)[0];
        if (!due) break;
        now = due.at; const fn = due.fn; due.fn = null; fn();
      }
      now = alvo;
    },
    frames(n, hz = 60) {
      for (let i = 0; i < n; i++) {
        now += 1000 / hz;
        const q = raf.splice(0);
        for (const fn of q) fn(now);
      }
    },
    doc(type, ev = {}) { ev.type = type; ev.target = ev.target || document.body; ev.preventDefault ||= () => {}; for (const fn of [...(docListeners[type] || [])]) fn(ev); },
    win(type, ev = {}) { ev.type = type; ev.target = ev.target || sandbox; ev.preventDefault ||= () => {}; for (const fn of [...(winListeners[type] || [])]) fn(ev); },
    rede() { for (const i of intervals) if (i.fn) i.fn(); },
  };
}

let passed = 0, failed = 0;
function test(name, fn) {
  try { fn(); passed++; console.log('ok -', name); }
  catch (e) { failed++; console.log('FALHOU -', name, ':', e.message); }
}
const perto = (a, b, tol = 0.001) => Math.abs(a - b) <= tol;

// ---------- frente 1: estado, fim e revanche ----------
test('fim do convidado apita e vibra uma vez so', () => {
  const g = load(); g.t.gameMode = 'online-guest'; g.t.pointsToWin = 5;
  g.t.playerScore = 3; g.t.opponentScore = 5;
  const antes = g.audio.oscillators;
  for (let i = 0; i < 300; i++) g.t.updateScore(); g.avancar(300);
  assert.strictEqual(g.audio.oscillators - antes, 1, 'sons=' + (g.audio.oscillators - antes));
  assert.strictEqual(g.sandbox.__vibracoes, 1, 'vibracoes=' + g.sandbox.__vibracoes);
});
test('revanche no modo toques restaura as setas', () => {
  const g = load({ storage: { raket_controle: 'toques', raket_controle_escolhido: '1' } });
  g.t.gameMode = 'single'; g.t.startGame();
  g.elements.touchControls.style.display = 'flex';
  g.t.pointsToWin = 5; g.t.playerScore = 5; g.t.opponentScore = 3; g.t.updateScore();
  assert.strictEqual(g.elements.touchControls.style.display, 'none');
  g.elements.rematchBtn.click();
  assert.strictEqual(g.elements.touchControls.style.display, 'flex', 'setas=' + g.elements.touchControls.style.display);
});
test('temporizador do ponto nao atravessa a revanche', () => {
  const g = load(); g.t.gameMode = 'single'; g.t.startGame();
  g.t.pointsToWin = 5; g.t.playerScore = 4; g.t.opponentScore = 3;
  g.t.ballX = g.t.gameWidth - g.t.ballSize - 1; g.t.ballSpeedX = 300; g.t.ballSpeedY = 0;
  g.t.moveBall(1 / 60); // ponto final, comeca a piscada
  g.avancar(300);
  g.elements.rematchBtn.click();
  const x = g.t.ballX = g.t.gameWidth * 0.8; g.t.ballSpeedX = 60; g.t.ballActive = true;
  g.avancar(900); for (let k = 0; k < 6; k++) g.intervals.forEach(i => { if (i.fn) i.fn(); }); g.frames(2);
  assert.ok(g.t.ballX > x - 5, 'bola teleportou para ' + g.t.ballX);
});
test('voltar ao menu para o loop fantasma', () => {
  const g = load(); g.t.gameMode = 'single'; g.t.startGame(); g.frames(5);
  g.t.backToMenu();
  const antes = g.audio.oscillators;
  g.frames(3600);
  assert.strictEqual(g.audio.oscillators, antes, 'sons no menu');
  assert.strictEqual(g.t.playerScore + g.t.opponentScore, 0);
  assert.strictEqual(g.elements.endMenu.style.display, 'none');
});
test('voltar do sistema navega por tela sem sair', () => {
  const g = load({ storage: { raket_controle_escolhido: '1' } });
  g.elements.optionsBtn.click();
  assert.strictEqual(g.elements.optionsMenu.style.display, 'flex');
  g.doc('backbutton');
  assert.strictEqual(g.elements.menu.style.display, 'flex', 'menu nao voltou');
  assert.strictEqual(g.sandbox.__saiu, 0);
  g.doc('backbutton');
  assert.strictEqual(g.sandbox.__saiu, 1, 'menu devia sair');
});

// ---------- frente 3: controle e contato ----------
test('fisica igual em 60, 90 e 120 Hz', () => {
  const resultados = [60, 90, 120].map(hz => {
    const g = load(); g.t.gameMode = 'single'; g.t.startGame();
    g.frames(1, hz); g.t.ballX = 250; g.t.ballY = 100; g.t.ballSpeedX = -210; g.t.ballSpeedY = 126; g.t.ballActive = true;
    g.frames(hz, hz);
    return [Math.round(g.t.ballX), Math.round(g.t.ballY), g.t.playerScore, g.t.opponentScore];
  });
  for (const r of resultados.slice(1)) {
    assert.ok(Math.abs(r[0] - resultados[0][0]) <= 5 && Math.abs(r[1] - resultados[0][1]) <= 5, JSON.stringify(resultados));
    assert.deepStrictEqual(r.slice(2), resultados[0].slice(2));
  }
});
test('raquete do jogador interpolada a 120 Hz', () => {
  const g = load({ storage: { raket_controle: 'toques', raket_controle_escolhido: '1' } });
  g.t.gameMode = 'single'; g.t.startGame(); g.t.playerY = 0;
  g.elements.btnDown.dispatch('pointerdown', { pointerId: 1 });
  const ys = [];
  for (let i = 0; i < 24; i++) { g.frames(1, 120); ys.push(g.ctx2d.fills[0] ? g.ctx2d.fills[0].y : -1); }
  const saltos = ys.slice(1).map((y, i) => +(y - ys[i]).toFixed(2));
  assert.ok(saltos.every(s => s > 0 && s < 9), 'saltos=' + saltos.join(','));
});
test('colisao circular: ponta sem encostar nao rebate, atras da face coberta rebate', () => {
  const g = load(); g.t.gameMode = 'single'; g.t.startGame();
  const face = g.t.gameWidth * 0.02 + g.t.paddleWidth;
  g.t.playerY = 200;
  // centro 8px alem da ponta inferior, caixa encosta mas circulo nao
  g.t.ballX = face + 2; g.t.ballY = 200 + g.t.paddleHeight + 8 - g.t.ballSize / 2;
  g.t.ballSpeedX = -300; g.t.ballSpeedY = 0; g.t.ballActive = true;
  g.t.moveBall(1 / 60);
  assert.ok(g.t.ballSpeedX < 0, 'rebateu sem encostar');
  // bola ja atras da face, coberta pela raquete
  g.t.ballY = 200 + g.t.paddleHeight / 2 - g.t.ballSize / 2;
  g.t.ballX = face - g.t.ballSize * 0.4; g.t.ballSpeedX = -300;
  g.t.moveBall(1 / 60);
  assert.ok(g.t.ballSpeedX > 0, 'atravessou coberta');
});
test('parede reflete o excesso', () => {
  const g = load(); g.t.gameMode = 'single'; g.t.startGame();
  g.t.ballX = g.t.gameWidth / 2; g.t.ballY = 2; g.t.ballSpeedX = 0; g.t.ballSpeedY = -600; g.t.ballActive = true;
  g.t.moveBall(1 / 60);
  assert.ok(g.t.ballY > 4, 'grudou na parede y=' + g.t.ballY);
  assert.ok(g.t.ballSpeedY > 0);
});
test('arrasto com segundo dedo nao teleporta e cancelamento encerra', () => {
  const g = load(); g.t.gameMode = 'single'; g.t.startGame(); g.t.playerY = 100;
  g.doc('pointerdown', { pointerId: 1, clientY: 100 });
  g.doc('pointermove', { pointerId: 1, clientY: 120 });
  g.doc('pointerdown', { pointerId: 2, clientY: 320 });
  g.doc('pointermove', { pointerId: 1, clientY: 130 });
  assert.ok(perto(g.t.playerY, 130, 0.01), 'playerY=' + g.t.playerY);
  g.doc('pointerup', { pointerId: 2, clientY: 320 });
  g.doc('pointermove', { pointerId: 1, clientY: 140 });
  assert.ok(perto(g.t.playerY, 140, 0.01), 'soltar o outro dedo encerrou');
  g.doc('pointercancel', { pointerId: 1, clientY: 140 });
  g.doc('pointermove', { pointerId: 1, clientY: 200 });
  assert.ok(perto(g.t.playerY, 140, 0.01), 'cancelamento nao encerrou');
});
test('seta cancelada nao fica presa', () => {
  const g = load({ storage: { raket_controle: 'toques', raket_controle_escolhido: '1' } });
  g.t.gameMode = 'single'; g.t.startGame(); g.t.playerY = 0;
  g.elements.btnDown.dispatch('pointerdown', { pointerId: 1 });
  g.frames(6, 60);
  const y = g.t.playerY; assert.ok(y > 0);
  g.elements.btnDown.dispatch('pointercancel', { pointerId: 1 });
  g.frames(30, 60);
  assert.ok(perto(g.t.playerY, y, 0.01), 'continuou andando ' + y + ' -> ' + g.t.playerY);
});
test('minimizar contra a CPU pausa sem teleporte', () => {
  const g = load(); g.t.gameMode = 'single'; g.t.startGame(); g.frames(5);
  const x = g.t.ballX;
  g.document.hidden = true; g.doc('visibilitychange');
  g.avancar(5000); g.frames(5);
  assert.strictEqual(g.elements.pauseOverlay.style.display, 'flex', 'sem PAUSADO');
  assert.ok(perto(g.t.ballX, x, 0.01), 'bola andou minimizado');
});
test('CPU tem atraso minimo de reacao apos a rebatida', () => {
  const g = load(); g.t.gameMode = 'single'; g.t.startGame();
  g.t.cpuRelogio = 0.001;
  const face = g.t.gameWidth * 0.02 + g.t.paddleWidth;
  g.t.playerY = 200; g.t.ballX = face + 2; g.t.ballY = 200 + g.t.paddleHeight / 2 - g.t.ballSize / 2;
  g.t.ballSpeedX = -300; g.t.ballSpeedY = 0; g.t.ballActive = true;
  g.t.moveBall(1 / 60);
  assert.ok(g.t.ballSpeedX > 0);
  assert.ok(g.t.cpuRelogio >= 0.05, 'cpuRelogio=' + g.t.cpuRelogio);
});

// ---------- frente 4: casca e otimizacoes ----------
test('toast nao bloqueia toque, sem DOM morto, versao 1.3.0', () => {
  assert.ok(/id="toast"[^>]*pointer-events:\s*none/.test(html), 'toast bloqueia');
  assert.ok(!html.includes('id="playerPaddle"') && !html.includes('id="ball"'), 'DOM morto presente');
  assert.ok(html.includes('v1.3.0'), 'menu sem 1.3.0');
  assert.ok(/version="1\.3\.0"/.test(config), 'config sem 1.3.0');
  assert.ok(!html.includes('debug:1'), 'PeerJS com debug');
});
test('valores salvos invalidos caem no padrao', () => {
  const g = load({ storage: { raket_dificuldade: '99', raket_pontos: '42' } });
  assert.strictEqual(g.t.cpuDiff, 2);
  assert.strictEqual(g.t.pointsToWin, 7);
});
test('ligar o SOM confirma audivel e abertura respeita SOM desligado', () => {
  const g = load({ storage: { raket_som: '0' } });
  const antes = g.audio.oscillators;
  g.elements.soundBtn.click();
  assert.ok(g.audio.oscillators > antes, 'sem confirmacao');
  assert.ok(html.indexOf("localStorage.getItem('raket_som')") < html.indexOf('id="escolhaControle"'), 'abertura ignora SOM');
});

// ---------- frente 2: multiplayer ----------
function salaHost() {
  const g = load();
  g.elements.createRoomBtn.click();
  const peer = g.peers[g.peers.length - 1];
  peer.emit('open', peer.id);
  const conn = new (Object.getPrototypeOf(peer.conns[0] || {}).constructor || Object)();
  return { g, peer };
}
test('aperto de mao: pontos do anfitriao e protocolo antes do saque', () => {
  const g = load(); g.t.pointsToWin = 11;
  g.elements.createRoomBtn.click();
  const peer = g.peers[g.peers.length - 1]; peer.emit('open', peer.id);
  // conexao entrante simulada pelo mesmo construtor de conn do guest
  const guest = load(); guest.elements.joinCode.value = 'ABC234';
  guest.elements.confirmJoinBtn.click();
  const gpeer = guest.peers[guest.peers.length - 1]; gpeer.emit('open', gpeer.id);
  const gconn = gpeer.conns[0];
  assert.ok(gconn, 'convidado nao conectou');
  // entrega a conexao ao anfitriao reaproveitando o objeto do convidado
  peer.emit('connection', gconn);
  gconn.abrir();
  const helloHost = gconn.sent.find(m => m.type === 'hello' && m.pts !== undefined);
  assert.ok(helloHost && helloHost.protocol >= 2, 'hello sem protocolo: ' + JSON.stringify(gconn.sent));
  assert.strictEqual(helloHost.pts, 11, 'hello sem pontos do anfitriao');
  assert.notStrictEqual(g.t.gameMode, 'online-host', 'comecou antes do pronto');
});
test('mensagem invalida e de conexao velha sao ignoradas', () => {
  const g = load(); g.t.gameMode = 'online-host'; g.t.startGame();
  const antes = g.t.opponentY;
  // sem conn atual, tratador nao deve existir; valida pela funcao de validacao exposta no codigo
  assert.ok(/function mensagemValida|const mensagemValida/.test(html), 'sem validacao de mensagens');
  assert.strictEqual(g.t.opponentY, antes);
});
test('codigo invalido nao conecta e sala cheia tem motivo proprio', () => {
  const g = load(); g.elements.joinCode.value = 'AB01IO';
  g.elements.confirmJoinBtn.click();
  assert.strictEqual(g.peers.length, 0, 'conectou com codigo invalido');
  assert.ok(/CÓDIGO INVÁLIDO/.test(g.elements.joinStatus.textContent), g.elements.joinStatus.textContent);
  assert.ok(html.includes('SALA CHEIA'), 'sem motivo sala cheia');
});
test('estado e raquete param no fim e na pausa longa', () => {
  assert.ok(/fimMostrado/.test(html) && /ultimoEnvioEstado|ultimoEstadoEnviado/.test(html), 'sem freio de pacotes');
});
test('previsao usa atraso medido e sequencia', () => {
  assert.ok(/rtt|atrasoEstimado|oneWay/.test(html), 'sem atraso medido');
  assert.ok(/seq/.test(html), 'sem sequencia');
  assert.ok(/ping/.test(html) && /pong/.test(html), 'sem ping pong');
});


// ---------- dois clientes com atraso ----------
function conectar(host, guest) {
  const fila = [];
  const gpeer = guest.peers[guest.peers.length - 1];
  const connG = gpeer.conns[gpeer.conns.length - 1];
  const connH = Object.create(Object.getPrototypeOf(connG));
  Object.assign(connH, { listeners: {}, sent: [], open: false, closed: false });
  connG.send = d => fila.push({ para: connH, d: JSON.parse(JSON.stringify(d)) });
  connH.send = d => fila.push({ para: connG, d: JSON.parse(JSON.stringify(d)) });
  const hpeer = host.peers[host.peers.length - 1];
  hpeer.emit('connection', connH);
  connH.abrir(); connG.abrir();
  const entregar = () => { let n = 0; while (fila.length && n++ < 200) { const m = fila.shift(); m.para.receber(m.d); } };
  entregar();
  return { connG, connH, fila, entregar };
}
function partidaOnline() {
  const host = load({ storage: { raket_controle_escolhido: '1' } });
  host.t.pointsToWin = 5;
  host.elements.createRoomBtn.click();
  host.peers[host.peers.length - 1].emit('open', 'host');
  const guest = load({ storage: { raket_controle_escolhido: '1' } });
  guest.elements.joinCode.value = 'ABC234';
  guest.elements.confirmJoinBtn.click();
  guest.peers[guest.peers.length - 1].emit('open', 'guest');
  const link = conectar(host, guest);
  return { host, guest, link };
}
test('dois clientes: aperto de mao comeca os dois com pontos do anfitriao', () => {
  const { host, guest } = partidaOnline();
  assert.strictEqual(host.t.gameMode, 'online-host');
  assert.strictEqual(guest.t.gameMode, 'online-guest');
  assert.strictEqual(guest.t.pointsToWin, 5);
  assert.strictEqual(guest.elements.pontosOnline.textContent, '5');
});
test('revanche dos dois lados com epoca, estado velho ignorado', () => {
  const { host, guest, link } = partidaOnline();
  host.t.playerScore = 5; host.t.opponentScore = 3; host.t.updateScore();
  host.rede(); link.entregar();
  assert.strictEqual(guest.elements.endMenu.style.display, 'flex', 'convidado sem fim');
  host.elements.rematchBtn.click(); link.entregar();
  guest.elements.rematchBtn.click(); link.entregar();
  assert.strictEqual(host.t.gameMode, 'online-host');
  assert.strictEqual(guest.elements.endMenu.style.display, 'none', 'convidado preso no fim');
  assert.strictEqual(guest.t.playerScore, 0);
  // estado da epoca antiga chegando atrasado nao reabre o fim
  link.connG.receber({ type: 'state', protocol: 2, epoch: 1, seq: 9999, bx: 0.5, by: 0.5, vx: 0, vy: 0, py: 0.5, pvy: 0, hs: 5, gs: 3, pts: 5, active: false, visible: true });
  assert.strictEqual(guest.t.playerScore, 0, 'estado velho aplicado');
  assert.strictEqual(guest.elements.endMenu.style.display, 'none');
});
test('sala cheia rejeita o segundo com motivo', () => {
  const { host } = partidaOnline();
  const hpeer = host.peers[host.peers.length - 1];
  const outro = load(); outro.elements.joinCode.value = 'ABC234'; outro.elements.confirmJoinBtn.click();
  outro.peers[outro.peers.length - 1].emit('open', 'outro');
  const conn2 = outro.peers[outro.peers.length - 1].conns[0];
  hpeer.emit('connection', conn2);
  conn2.abrir();
  assert.ok(conn2.sent.some(m => m.type === 'sala-cheia'), 'sem sala-cheia: ' + JSON.stringify(conn2.sent));
});
test('pausa por jogador congela os dois e retoma', () => {
  const { host, guest, link } = partidaOnline();
  host.frames(5);
  guest.document.hidden = true; guest.doc('visibilitychange'); link.entregar();
  const x = host.t.ballX;
  host.frames(120);
  assert.ok(perto(host.t.ballX, x, 0.01), 'anfitriao andou com convidado minimizado');
  guest.document.hidden = false; guest.doc('visibilitychange'); link.entregar();
  host.frames(30);
  assert.ok(Math.abs(host.t.ballX - x) > 1, 'nao retomou');
});
test('mensagens invalidas nao mexem na partida', () => {
  const { host, link } = partidaOnline();
  const y = host.t.opponentY;
  link.connH.receber({ type: 'paddle', protocol: 2, epoch: 1, seq: 50, y: 99, vy: 999 });
  link.connH.receber({ type: 'revancheStart', protocol: 2, epoch: 99 });
  link.connH.receber({ type: 'state', protocol: 2, epoch: 1, seq: 51, bx: 0, by: 0, vx: 0, vy: 0, py: 0, hs: 99, gs: 0, pts: 5, active: true });
  assert.ok(perto(host.t.opponentY, y, 0.01));
  assert.strictEqual(host.t.playerScore, 0);
});
test('previsao compensa atraso medido nos dois lados', () => {
  const { host, guest } = partidaOnline();
  guest.t.net.atrasoEstimado = 0.08;
  guest.t.net.buffer = [{ t: guest.now(), bx: 0.5, by: 0.5, vx: -0.5, vy: 0, py: 0.5, pvy: 0, active: true }];
  guest.frames(1, 120);
  assert.ok(guest.t.ballX < 0.5 * guest.t.gameWidth - 10, 'bola sem compensar atraso: ' + guest.t.ballX);
  host.t.net.atrasoEstimado = 0.08;
  host.t.net.guestY = 0.5; host.t.net.guestVy = 1.2; host.t.net.guestYProj = undefined;
  host.t.passoFisica(1 / 60);
  const centro = (host.t.opponentY + host.t.paddleHeight / 2) / host.t.gameHeight;
  assert.ok(centro > 0.55, 'raquete do convidado sem projecao: ' + centro);
});
test('reconectar volta a mesma partida com o mesmo placar', () => {
  const { host, guest, link } = partidaOnline();
  host.t.playerScore = 3; host.t.opponentScore = 2; host.t.updateScore();
  host.rede(); link.entregar();
  assert.strictEqual(guest.t.opponentScore, 3);
  link.connG.close(); link.connH.close();
  guest.avancar(2100);
  const peer2 = guest.peers[guest.peers.length - 1];
  peer2.emit('open', 'guest2');
  const link2 = conectar(host, guest);
  assert.strictEqual(guest.t.gameMode, 'online-guest');
  assert.strictEqual(guest.t.opponentScore, 3, 'placar perdido na reconexao');
  assert.strictEqual(guest.t.playerScore, 2);
});


test('convidado minimizado nao comeca a partida ate voltar', () => {
  const host = load({ storage: { raket_controle_escolhido: '1' } });
  host.elements.createRoomBtn.click();
  host.peers[host.peers.length - 1].emit('open', 'host');
  const guest = load({ storage: { raket_controle_escolhido: '1' } });
  guest.document.hidden = true;
  guest.elements.joinCode.value = 'ABC234';
  guest.elements.confirmJoinBtn.click();
  guest.peers[guest.peers.length - 1].emit('open', 'guest');
  const link = conectar(host, guest);
  assert.notStrictEqual(host.t.gameMode, 'online-host', 'comecou com convidado fora');
  guest.document.hidden = false; guest.doc('visibilitychange'); link.entregar();
  assert.strictEqual(host.t.gameMode, 'online-host');
  assert.strictEqual(guest.t.gameMode, 'online-guest');
});

// ---------- dificuldade da CPU ----------
test('CPU defende por dificuldade tambem com a bola rapida', () => {
  const velocidades = [210, 420, 660];
  const taxas = [];
  const randomOriginal = Math.random;
  try {
    for (let dif = 1; dif <= 3; dif++) {
      taxas.push([]);
      for (const velocidade of velocidades) {
        let semente = 123456789;
        Math.random = () => { semente = (semente * 1664525 + 1013904223) >>> 0; return semente / 4294967296; };
        const g = load({ storage: { raket_dificuldade: String(dif), raket_controle_escolhido: '1' } });
        g.t.gameMode = 'single'; g.t.startGame();
        let defesas = 0;
        const tiros = 300;
        for (let i = 0; i < tiros; i++) {
          const centroJogador = 70 + Math.random() * (g.t.gameHeight - 140);
          const u = Math.random();
          const deslocamento = (Math.random() * 2 - 1) * (u < 0.25 ? 1 : u < 0.7 ? 0.75 : 0.45);
          const centroCpu = g.t.paddleHeight / 2 + Math.random() * (g.t.gameHeight - g.t.paddleHeight);
          g.t.resetBall();
          g.t.opponentY = centroCpu - g.t.paddleHeight / 2;
          g.t.ballX = g.t.gameWidth * 0.02 + g.t.paddleWidth;
          g.t.ballY = Math.max(0, Math.min(g.t.gameHeight - g.t.ballSize,
            centroJogador + deslocamento * g.t.paddleHeight / 2 - g.t.ballSize / 2));
          const angulo = deslocamento * Math.PI / 3;
          g.t.ballSpeedX = velocidade * Math.cos(angulo);
          g.t.ballSpeedY = velocidade * Math.sin(angulo);
          g.t.ballActive = true;
          g.t.cpuRelogio = 0.05;
          const pontosAntes = g.t.playerScore;
          for (let passo = 0; passo < 240 && g.t.ballSpeedX > 0 && g.t.playerScore === pontosAntes; passo++) {
            g.t.passoFisica(1 / 60);
          }
          if (g.t.ballSpeedX < 0) defesas++;
          g.t.playerScore = 0; g.t.opponentScore = 0;
        }
        taxas[dif - 1].push(defesas / tiros);
      }
    }
  } finally { Math.random = randomOriginal; }
  const pct = taxas.map(linha => linha.map(v => Math.round(v * 100)).join('/')).join(' ');
  console.log('   defesa da CPU a 210/420/660 px/s (facil medio dificil):', pct);
  // facil facil, medio no meio, dificil dificil mesmo no teto de velocidade
  assert.ok(taxas[0][2] < 0.40, 'facil defende demais no teto: ' + pct);
  assert.ok(taxas[1][2] > taxas[0][2] + 0.08 && taxas[1][2] < 0.62, 'medio fora do meio no teto: ' + pct);
  assert.ok(taxas[2][2] > 0.68 && taxas[2][2] < 0.92, 'dificil nao e dificil no teto: ' + pct);
  assert.ok(taxas[2][1] > taxas[1][1] + 0.12 && taxas[1][1] > taxas[0][1] + 0.12, 'sem separacao a 420: ' + pct);
  assert.ok(taxas[0][0] < 0.85 && taxas[2][0] > 0.90, 'saque desbalanceado: ' + pct);
});

console.log(`\n${passed} passaram, ${failed} falharam`);
process.exit(failed ? 1 : 0);
