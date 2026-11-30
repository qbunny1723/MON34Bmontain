"""登頂計畫 3D 版 — Flask 權威伺服器。

狀態、隨機、回合與勝負都只在這裡決定；前端只負責呈現。
啟動：python app.py（預設 http://127.0.0.1:5036）
測試模式：設定環境變數 SUMMIT_TEST=1 後可用 /api/test/dice 塞入固定骰序。
"""
import os
import secrets
import threading

from flask import Flask, jsonify, render_template, request, session

import rules

app = Flask(__name__)
app.secret_key = os.environ.get("SUMMIT_SECRET") or secrets.token_hex(16)
app.config["SESSION_COOKIE_NAME"] = "summit_plan_claude"
TEST_MODE = os.environ.get("SUMMIT_TEST") == "1"

GAMES: dict[str, rules.Game] = {}
SEEN_ACTIONS: dict[str, dict] = {}   # game_id -> {action_id: version_after}
LOCK = threading.Lock()


def err(code, message, status=400, game=None):
    body = {"ok": False, "error": code, "message": message}
    if game is not None:
        body["state"] = game.to_dict()
    return jsonify(body), status


def current_game():
    gid = session.get("gid")
    return GAMES.get(gid) if gid else None


def clean_names(raw):
    if not isinstance(raw, list) or not 2 <= len(raw) <= 4:
        return None
    out = []
    for i, n in enumerate(raw):
        n = str(n or "").strip()[:10] or f"玩家{i + 1}"
        out.append(n)
    return out


def create(names):
    g = rules.Game(names)
    g.id = secrets.token_hex(6)
    with LOCK:
        GAMES[g.id] = g
        SEEN_ACTIONS[g.id] = {}
        if len(GAMES) > 200:  # 簡單回收最舊的局
            old = next(iter(GAMES))
            GAMES.pop(old, None)
            SEEN_ACTIONS.pop(old, None)
    session["gid"] = g.id
    return g


@app.get("/")
def index():
    return render_template("index.html", test_mode=TEST_MODE)


@app.get("/api/board")
def api_board():
    return jsonify(rules.board_dict())


@app.post("/api/new")
def api_new():
    data = request.get_json(silent=True) or {}
    names = clean_names(data.get("names"))
    if not names:
        return err("bad_players", "人數必須在 2 到 4 人之間")
    g = create(names)
    return jsonify({"ok": True, "state": g.to_dict(), "events": []})


@app.post("/api/restart")
def api_restart():
    g = current_game()
    if not g:
        return err("no_game", "目前沒有進行中的遊戲，請先開局", 404)
    ng = create(list(g.names))
    return jsonify({"ok": True, "state": ng.to_dict(), "events": []})


@app.get("/api/state")
def api_state():
    g = current_game()
    if not g:
        return err("no_game", "目前沒有進行中的遊戲", 404)
    return jsonify({"ok": True, "state": g.to_dict()})


@app.post("/api/action")
def api_action():
    g = current_game()
    if not g:
        return err("no_game", "目前沒有進行中的遊戲，請先開局", 404)
    data = request.get_json(silent=True) or {}
    kind = data.get("type")
    actor = data.get("actor")
    version = data.get("version")
    action_id = str(data.get("action_id") or "")[:64]
    if not isinstance(actor, int) or isinstance(actor, bool):
        return err("bad_actor", "缺少行動者", game=g)
    if not action_id:
        return err("bad_action_id", "缺少動作識別碼", game=g)
    with LOCK:
        seen = SEEN_ACTIONS.setdefault(g.id, {})
        if action_id in seen:
            return err("duplicate", "這個動作已經處理過了（重送已忽略）", 409, g)
        if version != g.version:
            return err("stale", "畫面狀態已過時，已同步為最新狀態", 409, g)
        try:
            events = g.act(kind, actor)
        except rules.RuleError as e:
            return err(e.code, e.message, 400 if e.code != "not_your_turn" else 409, g)
        seen[action_id] = g.version
        if len(seen) > 500:
            seen.pop(next(iter(seen)))
        return jsonify({"ok": True, "state": g.to_dict(), "events": events})


@app.post("/api/test/dice")
def api_test_dice():
    if not TEST_MODE:
        return err("forbidden", "僅限測試模式", 403)
    g = current_game()
    if not g:
        return err("no_game", "目前沒有進行中的遊戲", 404)
    data = request.get_json(silent=True) or {}
    q = [int(x) for x in data.get("queue", []) if 1 <= int(x) <= 6]
    g.dice.queue = q
    return jsonify({"ok": True, "queue": q})


@app.post("/api/test/setup")
def api_test_setup():
    """測試配置：直接擺放位置與階段（只在 SUMMIT_TEST=1 時存在）。"""
    if not TEST_MODE:
        return err("forbidden", "僅限測試模式", 403)
    g = current_game()
    if not g:
        return err("no_game", "目前沒有進行中的遊戲", 404)
    data = request.get_json(silent=True) or {}
    if "positions" in data:
        for pl, pos in zip(g.players, data["positions"]):
            pl.pos = int(pos)
            pl.skip = False
    if "order" in data:
        g.order = [int(x) for x in data["order"]]
        g.order_pending = []
        g.phase = "play"
        g.turn = 0
    g.version += 1
    return jsonify({"ok": True, "state": g.to_dict()})


if __name__ == "__main__":
    port = int(os.environ.get("SUMMIT_PORT", "5036"))
    print(f"登頂計畫 3D：請用 Chrome 開啟 http://127.0.0.1:{port}" + ("（測試模式）" if TEST_MODE else ""))
    app.run(host="127.0.0.1", port=port, debug=False, threaded=True)
