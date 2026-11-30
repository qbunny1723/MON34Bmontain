"""登頂計畫（Summit Plan）規則核心。

規則依據：第B組-第一週.py（實際程式）＋期中報告第 2～5 頁。
本模組不做任何 I/O，所有隨機都經過可注入的 Dice，方便以固定骰序測試。
"""
from __future__ import annotations

import random
from dataclasses import dataclass, field

RULES_VERSION = "v1.0（依第一週程式 第B組-第一週.py）"

GOAL = 100
START = 1
# 原程式 init_game() 的 board_data；已逐格對照期中報告第 2 頁地圖
VINES = {7: 32, 18: 50, 47: 56, 65: 88}
ROCKFALLS = (15, 30, 45, 75, 90)
ANIMALS = (38, 52, 69, 85)
SUPPLY_STATIONS = (20, 40, 60, 80)  # 有序清單（由低到高）

COLORS = [
    {"key": "red", "name": "紅", "hex": "#d8452f", "flag": "triangle", "flag_name": "三角旗"},
    {"key": "blue", "name": "藍", "hex": "#2f6fd8", "flag": "square", "flag_name": "方旗"},
    {"key": "yellow", "name": "黃", "hex": "#e8b520", "flag": "swallow", "flag_name": "燕尾旗"},
    {"key": "green", "name": "綠", "hex": "#4fa83a", "flag": "pennant", "flag_name": "長三角旗"},
]

# 靜態圖鑑（介面「規則與圖鑑」用）
CODEX = [
    {"kind": "vine", "icon": "🌿", "name": "藤蔓", "cells": sorted(VINES),
     "effect": "剛好停在藤蔓起點，直接攀爬到上方（7→32、18→50、47→56、65→88）。"},
    {"kind": "rock", "icon": "🪨", "name": "落石", "cells": list(ROCKFALLS),
     "effect": "停在落石格，下一次輪到自己時暫停休息一回合。"},
    {"kind": "animal", "icon": "🐾", "name": "野生動物", "cells": list(ANIMALS),
     "effect": "停在動物格，沿原路退回後方最近的補給站；退回後不觸發補給站。"},
    {"kind": "supply", "icon": "⛺", "name": "補給站", "cells": list(SUPPLY_STATIONS),
     "effect": "停在補給站，立刻多擲 1 顆骰子繼續前進（落點可再觸發特殊格）。"},
    {"kind": "goal", "icon": "🚩", "name": "山頂終點", "cells": [GOAL],
     "effect": "必須剛好走到第 100 格；超出的步數往回退。"},
]


class Dice:
    """骰子來源。正式遊玩用 random；測試可塞入固定骰序 queue。"""

    def __init__(self, seed=None):
        self.rng = random.Random(seed)
        self.queue: list[int] = []

    def die(self) -> int:
        if self.queue:
            return self.queue.pop(0)
        return self.rng.randint(1, 6)


def roll_pair(dice: Dice) -> tuple[int, int]:
    """原程式 roll_dice(2)：兩顆骰子點數相加後使用。"""
    return dice.die(), dice.die()


def bounce_move(pos: int, steps: int) -> dict:
    """原程式 calculate_move()：超過 100 時，多出的步數往回退。回傳最終位置與逐格路徑（不含出發格）。"""
    target = pos + steps
    if target <= GOAL:
        return {"to": target, "path": list(range(pos + 1, target + 1)), "bounced": False, "overshoot": 0}
    overshoot = target - GOAL
    final = GOAL - overshoot
    path = list(range(pos + 1, GOAL + 1)) + list(range(GOAL - 1, final - 1, -1))
    return {"to": final, "path": path, "bounced": True, "overshoot": overshoot}


def find_supply(pos: int) -> int:
    """原程式：取所有「小於目前位置」的補給站中最大者；沒有就回第 1 格。"""
    behind = [s for s in SUPPLY_STATIONS if s < pos]
    return max(behind) if behind else START


def resolve_forest_cell(pos: int) -> dict:
    """單格判定（原程式 check_special_tile 的分支順序：藤蔓→落石→動物→補給站）。"""
    if pos in VINES:
        return {"kind": "vine", "to": VINES[pos]}
    if pos in ROCKFALLS:
        return {"kind": "rock"}
    if pos in ANIMALS:
        return {"kind": "animal", "to": find_supply(pos)}
    if pos in SUPPLY_STATIONS:
        return {"kind": "supply"}
    return {"kind": "none"}


class RuleError(Exception):
    def __init__(self, code: str, message: str):
        super().__init__(message)
        self.code = code
        self.message = message


@dataclass
class Player:
    name: str
    color: dict
    pos: int = START
    skip: bool = False
    order_roll: tuple | None = None
    moves: int = 0


@dataclass
class Game:
    names: list
    dice: Dice = field(default_factory=Dice)
    id: str = ""

    def __post_init__(self):
        if not 2 <= len(self.names) <= 4:
            raise RuleError("bad_players", "人數必須在 2 到 4 人之間")
        self.players = [Player(n, COLORS[i]) for i, n in enumerate(self.names)]
        self.phase = "order"          # order → play ⇄ bonus → over
        self.order: list[int] = []
        self.order_pending = list(range(len(self.players)))  # 待擲比大小的玩家
        self.order_round = 1
        self.turn = 0                 # self.order 的索引
        self.round = 1
        self.winner: int | None = None
        self.version = 1
        self.log: list[str] = []
        self.last_roll: dict | None = None
        self.last_effect = "請依序擲雙骰比大小，點數大的先出發。"

    # ---------- 查詢 ----------
    def current(self) -> int | None:
        if self.phase == "order":
            return self.order_pending[0] if self.order_pending else None
        if self.phase in ("play", "bonus"):
            return self.order[self.turn]
        return None

    def legal_actions(self) -> list[dict]:
        cur = self.current()
        if self.phase == "order":
            return [{"type": "order_roll", "actor": cur, "label": "擲雙骰比大小"}]
        if self.phase == "play":
            return [{"type": "roll", "actor": cur, "label": "擲 2 顆骰子前進"}]
        if self.phase == "bonus":
            return [{"type": "roll_bonus", "actor": cur, "label": "擲 1 顆補給獎勵骰"}]
        return []

    # ---------- 動作 ----------
    def act(self, kind: str, actor) -> list[dict]:
        if self.phase == "over":
            raise RuleError("game_over", "本局已結束，請重新開局")
        legal = self.legal_actions()
        match = [a for a in legal if a["type"] == kind]
        if not match:
            raise RuleError("illegal_action", f"現在不能這樣做，目前只能：{legal[0]['label']}")
        if actor != match[0]["actor"]:
            who = self.players[match[0]["actor"]].name
            raise RuleError("not_your_turn", f"現在輪到 {who}")
        events: list[dict] = []
        if kind == "order_roll":
            self._order_roll(actor, events)
        elif kind == "roll":
            self._roll(actor, events)
        else:
            self._bonus(actor, events)
        self.version += 1
        return events

    def _order_roll(self, p: int, ev: list):
        a, b = roll_pair(self.dice)
        self.players[p].order_roll = (a, b)
        self.last_roll = {"player": p, "dice": [a, b], "total": a + b, "bonus": False, "order": True}
        ev.append({"type": "order_roll", "player": p, "dice": [a, b], "total": a + b})
        self._say(f"{self.players[p].name} 比大小擲出 {a}+{b}={a + b}")
        self.last_effect = f"{self.players[p].name} 比大小擲出 {a + b} 點。"
        self.order_pending.pop(0)
        if self.order_pending:
            return
        totals = {i: sum(pl.order_roll) for i, pl in enumerate(self.players)}
        vals = list(totals.values())
        tied = [i for i in range(len(self.players)) if vals.count(totals[i]) > 1]
        if tied:  # 原程式 decide_turn_order：同分者重骰，直到所有人點數都不同
            self.order_pending = tied
            self.order_round += 1
            names = "、".join(self.players[i].name for i in tied)
            ev.append({"type": "order_tie", "players": tied})
            self._say(f"平手！{names} 加賽重骰")
            self.last_effect = f"平手！{names} 需要加賽重骰。"
            return
        self.order = sorted(totals, key=lambda i: totals[i], reverse=True)
        self.phase = "play"
        ev.append({"type": "order_set", "order": list(self.order)})
        seq = " → ".join(self.players[i].name for i in self.order)
        self._say(f"出發順序：{seq}")
        self.last_effect = f"出發順序確定：{seq}"
        ev.append({"type": "turn", "player": self.order[0], "round": self.round})

    def _roll(self, p: int, ev: list):
        a, b = roll_pair(self.dice)
        pl = self.players[p]
        self.last_roll = {"player": p, "dice": [a, b], "total": a + b, "bonus": False}
        ev.append({"type": "dice", "player": p, "dice": [a, b], "total": a + b})
        self._say(f"{pl.name} 擲出 {a}+{b}={a + b}")
        self._move(p, a + b, ev)

    def _bonus(self, p: int, ev: list):
        d = self.dice.die()
        self.last_roll = {"player": p, "dice": [d], "total": d, "bonus": True}
        ev.append({"type": "bonus_dice", "player": p, "dice": [d], "total": d})
        self._say(f"{self.players[p].name} 獎勵骰擲出 {d}")
        self.phase = "play"
        self._move(p, d, ev)

    def _move(self, p: int, steps: int, ev: list):
        pl = self.players[p]
        mv = bounce_move(pl.pos, steps)
        ev.append({"type": "move", "player": p, "from": pl.pos, "to": mv["to"], "path": mv["path"],
                   "bounced": mv["bounced"], "overshoot": mv["overshoot"], "steps": steps})
        self.last_effect = f"前進 {steps} 步：第 {pl.pos} 格 → 第 {mv['to']} 格。"
        if mv["bounced"]:
            self._say(f"🚩 超過終點 {mv['overshoot']} 步，退到第 {mv['to']} 格")
            self.last_effect = f"🚩 超過終點 {mv['overshoot']} 步，反彈退到第 {mv['to']} 格。"
        pl.pos = mv["to"]
        pl.moves += 1
        if pl.pos == GOAL:  # 原程式：剛好抵達 100 不再檢查特殊格
            return self._win(p, ev)
        self._resolve_chain(p, ev)

    def _resolve_chain(self, p: int, ev: list):
        pl = self.players[p]
        while True:
            cell = resolve_forest_cell(pl.pos)
            k = cell["kind"]
            if k == "vine":
                ev.append({"type": "vine", "player": p, "from": pl.pos, "to": cell["to"]})
                self._say(f"🌿 {pl.name} 攀藤蔓 {pl.pos}→{cell['to']}")
                self.last_effect = f"🌿 攀上藤蔓：第 {pl.pos} 格 → 第 {cell['to']} 格（+{cell['to'] - pl.pos}）"
                pl.pos = cell["to"]
                continue
            if k == "rock":
                pl.skip = True
                ev.append({"type": "rock", "player": p, "cell": pl.pos})
                self._say(f"🪨 {pl.name} 在第 {pl.pos} 格遇落石，下回合休息")
                self.last_effect = f"🪨 第 {pl.pos} 格落石！{pl.name} 下一回合暫停休息。"
                break
            if k == "animal":
                to = cell["to"]
                ev.append({"type": "animal", "player": p, "from": pl.pos, "to": to,
                           "path": list(range(pl.pos - 1, to - 1, -1))})
                self._say(f"🐾 {pl.name} 遇野生動物 {pl.pos}→退回補給站 {to}")
                self.last_effect = f"🐾 第 {pl.pos} 格野生動物！退回第 {to} 格補給站（−{pl.pos - to}）。"
                pl.pos = to
                break  # 原程式：退回補給站視為避難，不再觸發額外擲骰
            if k == "supply":
                self.phase = "bonus"
                ev.append({"type": "supply", "player": p, "cell": pl.pos})
                self._say(f"⛺ {pl.name} 抵達補給站 {pl.pos}，獲得 1 顆獎勵骰")
                self.last_effect = f"⛺ 第 {pl.pos} 格補給站！立刻多擲 1 顆骰子。"
                return  # 同一回合，等待玩家擲獎勵骰
            break
        self._end_turn(ev)

    def _win(self, p: int, ev: list):
        self.phase = "over"
        self.winner = p
        ev.append({"type": "win", "player": p})
        self._say(f"🏆 {self.players[p].name} 登上第 100 格山頂！")
        self.last_effect = f"🏆 {self.players[p].name} 率先登頂，贏得勝利！"

    def _end_turn(self, ev: list):
        n = len(self.order)
        while True:
            self.turn += 1
            if self.turn >= n:
                self.turn = 0
                self.round += 1
            p = self.order[self.turn]
            pl = self.players[p]
            if pl.skip:  # 原程式：輪到時若 skip_turn 為 True，休息並解除
                pl.skip = False
                ev.append({"type": "rest", "player": p, "cell": pl.pos, "round": self.round})
                self._say(f"⏸ {pl.name} 因落石休息一回合")
                continue
            ev.append({"type": "turn", "player": p, "round": self.round})
            return

    def _say(self, text: str):
        self.log.append(text)
        del self.log[:-60]

    # ---------- 序列化 ----------
    def ranking(self) -> list[int]:
        idx = list(range(len(self.players)))
        return sorted(idx, key=lambda i: (i != self.winner, -self.players[i].pos,
                                          self.order.index(i) if i in self.order else i))

    def to_dict(self) -> dict:
        return {
            "id": self.id,
            "version": self.version,
            "rules_version": RULES_VERSION,
            "phase": self.phase,
            "round": self.round,
            "order_round": self.order_round,
            "current": self.current(),
            "order": list(self.order),
            "order_pending": list(self.order_pending),
            "winner": self.winner,
            "players": [{"name": pl.name, "color": pl.color, "pos": pl.pos, "skip": pl.skip,
                         "order_roll": list(pl.order_roll) if pl.order_roll else None,
                         "moves": pl.moves} for pl in self.players],
            "legal": self.legal_actions(),
            "last_roll": self.last_roll,
            "last_effect": self.last_effect,
            "log": self.log[-14:],
            "ranking": self.ranking() if self.phase == "over" else None,
        }


def board_dict() -> dict:
    return {"goal": GOAL, "start": START, "vines": {str(k): v for k, v in VINES.items()},
            "rockfalls": list(ROCKFALLS), "animals": list(ANIMALS),
            "supplies": list(SUPPLY_STATIONS), "codex": CODEX, "colors": COLORS,
            "rules_version": RULES_VERSION}
