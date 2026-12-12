/* 大屏与玩家端共用：REST 调用、WS 连接、文案与特效 */
(function (global) {
  const ITEMS = {
    peek: { name: '窥视镜', icon: '👁', hint: '偷看当前这杯' },
    swap: { name: '暗手调包', icon: '🔀', hint: '把当前杯和后面某杯互换' },
    double: { name: '烈酒加倍', icon: '🔥', hint: '当前杯若是毒酒，伤害翻倍' },
    handcuff: { name: '禁酒手铐', icon: '⛓', hint: '跳过目标下一次行动' }
  };

  const STATES = {
    LOBBY: '等待入座',
    ROUND_INTRO: '洗牌发道具',
    PLAYER_TURN: '行动中',
    ACTION_RESOLVE: '结算中',
    AUDIT_VOTE: '酒保对账',
    ACCUSE_FREEZE: '拍桌冻结',
    GAME_OVER: '游戏结束'
  };

  const $ = (sel, el = document) => el.querySelector(sel);

  const esc = s => String(s ?? '').replace(/[&<>"']/g, c =>
    ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

  async function api(method, path, body) {
    const res = await fetch(path, {
      method,
      headers: body ? { 'Content-Type': 'application/json' } : {},
      body: body ? JSON.stringify(body) : undefined
    });
    let json;
    try {
      json = await res.json();
    } catch {
      throw new Error(`网络错误（HTTP ${res.status}）`);
    }
    if (!json.ok) {
      const err = new Error(json.error?.message || '请求失败');
      err.code = json.error?.code;
      throw err;
    }
    return json.data;
  }

  /**
   * WebSocket 连接：心跳、seq 跳号补拉、时钟校准、断线重连。
   * 4xxx 关闭码为业务关闭（身份失效 / 顶号 / 房间解散），交给 onFatal，不再重连。
   */
  class Conn {
    constructor(roomId, token, { onMessage, onStatus, onFatal }) {
      Object.assign(this, { roomId, token, onMessage, onStatus, onFatal });
      this.n = 0;
      this.retry = 0;
      this.lastSeq = 0;
      this.offset = 0;
      this.stopped = false;
      document.addEventListener('visibilitychange', () => {
        if (document.visibilityState !== 'visible' || this.stopped) return;
        if (this.ws?.readyState === WebSocket.OPEN) this.send('sync_request', {});
        else if (this.ws?.readyState !== WebSocket.CONNECTING) this.open();
      });
    }

    open() {
      this.stopped = false;
      clearTimeout(this.retryTimer);
      const proto = location.protocol === 'https:' ? 'wss:' : 'ws:';
      const url = `${proto}//${location.host}/ws?roomId=${encodeURIComponent(this.roomId)}&token=${encodeURIComponent(this.token)}`;
      const ws = this.ws = new WebSocket(url);
      this.onStatus?.('connecting');
      ws.onopen = () => {
        this.retry = 0;
        this.lastSeq = 0;
        this.onStatus?.('open');
        clearInterval(this.pinger);
        this.pinger = setInterval(() => this.send('ping'), 15000);
      };
      ws.onmessage = e => {
        let m;
        try { m = JSON.parse(e.data); } catch { return; }
        this.handle(m);
      };
      ws.onclose = e => {
        if (ws !== this.ws) return;
        clearInterval(this.pinger);
        if (this.stopped) return;
        if (e.code >= 4000 && e.code < 5000) {
          this.stopped = true;
          this.onStatus?.('closed');
          this.onFatal?.(e.code);
          return;
        }
        this.onStatus?.('reconnecting');
        const delay = Math.min(8000, 1000 * 2 ** this.retry++);
        this.retryTimer = setTimeout(() => this.open(), delay);
      };
    }

    stop() {
      this.stopped = true;
      clearTimeout(this.retryTimer);
      clearInterval(this.pinger);
      this.ws?.close(1000);
    }

    send(event, payload) {
      if (this.ws?.readyState !== WebSocket.OPEN) {
        if (event !== 'ping' && event !== 'typing') toast('连接中断，正在重连…', 'bad');
        return false;
      }
      const msg = { event };
      if (event !== 'ping') msg.reqId = `r${++this.n}`;
      if (payload !== undefined) msg.payload = payload;
      this.ws.send(JSON.stringify(msg));
      return true;
    }

    handle(m) {
      if (m.serverTime) this.offset = m.serverTime - Date.now();
      if (m.seq != null) {
        if (this.lastSeq && m.seq > this.lastSeq + 1) this.send('sync_request', {});
        this.lastSeq = Math.max(this.lastSeq, m.seq);
      }
      this.onMessage?.(m);
    }

    now() {
      return Date.now() + this.offset;
    }

    /** 距 deadline 剩余秒数 */
    left(deadline) {
      return deadline ? Math.max(0, (deadline - this.now()) / 1000) : null;
    }
  }

  /** 用轻量事件修补本地快照，等待下一次全量快照覆盖 */
  function patch(snap, m) {
    if (!snap) return;
    const p = m.payload || {};
    const seat = id => snap.seats?.find(s => s.seatId === id);
    if (m.event === 'state_changed') {
      snap.state = p.state;
      snap.deadline = p.deadline ?? null;
      snap.currentTurnSeat = p.currentTurnSeat ?? null;
    } else if (m.event === 'audit_caption' && snap.audit?.auditId === p.auditId) {
      snap.auditCaption = p.text;
    } else if (m.event === 'typing_changed') {
      const s = seat(p.seatId);
      if (s) s.isTyping = p.typing;
    } else if (m.event === 'seat_presence') {
      const s = seat(p.seatId);
      if (s) s.connected = p.connected;
    }
  }

  function seatName(snap, id) {
    const s = snap?.seats?.find(x => x.seatId === id);
    return s ? `${id + 1}号 ${s.nickname}` : `${id + 1}号`;
  }

  /** 把广播事件翻译成一句话旁白，非剧情事件返回 null */
  function describe(m, name) {
    const p = m.payload || {};
    switch (m.event) {
      case 'round_started':
        return `第 ${p.round} 轮开始：${p.total} 杯酒，${p.safe} 杯安全，${p.poison} 杯恶魔毒酒`;
      case 'turn_started':
        return `轮到 ${name(p.seatId)}${p.extraTurn ? '（连动）' : ''}`
          + (p.skipped?.length ? `；${p.skipped.map(name).join('、')} 被铐住跳过` : '');
      case 'item_used': {
        const item = ITEMS[p.itemType]?.name || p.itemType;
        return `${name(p.actorSeat)} 使用了【${item}】${p.targetSeat != null ? `，目标 ${name(p.targetSeat)}` : ''}`;
      }
      case 'action_result': {
        const who = p.action === 'DRINK_SELF' ? `${name(p.actorSeat)} 自己干了` : `${name(p.actorSeat)} 敬了 ${name(p.drinkerSeat)} 一杯`;
        const what = p.drinkResult === 'poison'
          ? `☠ 毒酒${p.doubled ? '（加倍）' : ''}！-${p.damage} 血${p.eliminated ? '，当场倒下' : ''}`
          : `安全酒${p.extraTurn ? '，再来一回合' : '，无事发生'}`;
        return `${who}——${what}${p.timeout ? '（超时被灌）' : ''}`;
      }
      case 'accuse_started':
        return `🖐 ${name(p.accuserSeat)} 拍桌而起，指认 ${name(p.targetSeat)} 是 AI！`;
      case 'accuse_result':
        return p.success
          ? `⚡ 揭面成功！${name(p.targetSeat)} 是潜伏的 AI，当场出局`
          : `冤枉好人！${name(p.targetSeat)} 是真人，${name(p.accuserSeat)} 被灌下双倍毒酒`;
      case 'game_over':
        return p.winner === 'human' ? '真人阵营获胜！' : 'AI 阵营获胜……';
      default:
        return null;
    }
  }

  function hearts(hp, max) {
    const alive = Math.max(0, hp);
    return `<span class="hearts">${'♥'.repeat(alive)}<span class="lost">${'♥'.repeat(Math.max(0, max - alive))}</span></span>`;
  }

  function toast(text, kind = '') {
    let box = document.getElementById('toasts');
    if (!box) {
      box = document.createElement('div');
      box.id = 'toasts';
      document.body.append(box);
    }
    const d = document.createElement('div');
    d.className = kind;
    d.textContent = text;
    box.append(d);
    while (box.childElementCount > 3) box.firstElementChild.remove();
    setTimeout(() => d.remove(), 3200);
  }

  function fx(kind) {
    if (!document.querySelector('.fx-layer')) {
      const layer = document.createElement('div');
      layer.className = 'fx-layer';
      document.body.append(layer);
    }
    const cls = `fx-${kind}`;
    document.body.classList.remove(cls);
    void document.body.offsetWidth;
    document.body.classList.add(cls);
    setTimeout(() => document.body.classList.remove(cls), 1000);
  }

  function vibrate(pattern) {
    try { navigator.vibrate?.(pattern); } catch { /* 不支持时忽略 */ }
  }

  function storeGet(key) {
    try { return JSON.parse(localStorage.getItem(key)); } catch { return null; }
  }

  function storeSet(key, value) {
    try {
      if (value == null) localStorage.removeItem(key);
      else localStorage.setItem(key, JSON.stringify(value));
    } catch { /* 隐私模式下忽略 */ }
  }

  function auditResult(result) {
    const seats = result.checkedSeats.map(s => (s + 1) + '号').join('和');
    const clue = result.aiCount === 1 ? '恰有一人是 AI' : `有 ${result.aiCount} 个 AI`;
    return `第 ${result.auditId} 次对账 · ${seats}中，${clue}`;
  }

  function auditHistory(entries) {
    const votes = { TRUST: '信', DOUBT: '疑', ABSTAIN: '弃权', OUT: '出局' };
    return (entries || []).map(r => `<p><b>${esc(auditResult(r))}</b><br>对 ${r.topic.actorSeat + 1} 号的投票 · ${r.votes.map((v,i) => (i + 1) + '号' + votes[v]).join(' / ')}</p>`).join('');
  }

  function chatText(chat, target = chat.targetSeat) {
    return target == null ? chat.content : `@${target + 1}号 ${chat.content}`;
  }

  global.Mimic = { ITEMS, STATES, $, esc, api, Conn, patch, seatName, chatText, auditResult, auditHistory, describe, hearts, toast, fx, vibrate, storeGet, storeSet };
})(window);
