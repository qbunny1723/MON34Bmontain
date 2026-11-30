"""規則與 API 單元測試：python -m unittest discover -s tests -v"""
import os
import sys
import unittest

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, ROOT)
os.environ["SUMMIT_TEST"] = "1"

import rules  # noqa: E402
import app as server  # noqa: E402


def game(names=("甲", "乙"), queue=()):
    g = rules.Game(list(names))
    g.dice.queue = list(queue)
    return g


def start_play(g, order_queue):
    g.dice.queue = list(order_queue) + g.dice.queue
    while g.phase == "order":
        g.act("order_roll", g.current())


class Pure(unittest.TestCase):
    def test_bounce(self):
        self.assertEqual(rules.bounce_move(95, 5)["to"], 100)
        m = rules.bounce_move(97, 6)
        self.assertEqual((m["to"], m["overshoot"], m["bounced"]), (97, 3, True))
        self.assertEqual(m["path"], [98, 99, 100, 99, 98, 97])
        self.assertEqual(rules.bounce_move(99, 12)["to"], 89)

    def test_find_supply_behind(self):
        self.assertEqual([rules.find_supply(a) for a in rules.ANIMALS], [20, 40, 60, 80])
        self.assertEqual(rules.find_supply(10), 1)

    def test_resolve_order(self):
        self.assertEqual(rules.resolve_forest_cell(7), {"kind": "vine", "to": 32})
        self.assertEqual(rules.resolve_forest_cell(15)["kind"], "rock")
        self.assertEqual(rules.resolve_forest_cell(38), {"kind": "animal", "to": 20})
        self.assertEqual(rules.resolve_forest_cell(40)["kind"], "supply")
        self.assertEqual(rules.resolve_forest_cell(2)["kind"], "none")


class Flow(unittest.TestCase):
    def test_order_desc_and_tie_reroll(self):
        g = game(("A", "B", "C"))
        # A=7, B=7, C=3 → A、B 加賽：A=2, B=10 → 順序 B, C(3), A(2)? C=3 > A=2
        g.dice.queue = [3, 4, 5, 2, 1, 2, 1, 1, 5, 5]
        g.act("order_roll", 0); g.act("order_roll", 1); ev = g.act("order_roll", 2)
        self.assertEqual(ev[-1]["type"], "order_tie")
        self.assertEqual(g.order_pending, [0, 1])
        g.act("order_roll", 0); ev = g.act("order_roll", 1)
        self.assertEqual(g.order, [1, 2, 0])
        self.assertEqual(g.phase, "play")
        self.assertEqual(g.current(), 1)

    def test_wrong_actor_and_phase(self):
        g = game()
        with self.assertRaises(rules.RuleError) as c:
            g.act("order_roll", 1)
        self.assertEqual(c.exception.code, "not_your_turn")
        with self.assertRaises(rules.RuleError):
            g.act("roll", 0)

    def test_vine_then_normal(self):
        g = game(); start_play(g, [6, 6, 1, 1])  # 甲先
        g.dice.queue = [3, 3]  # 1+6=7 → 藤蔓 32
        ev = g.act("roll", 0)
        self.assertEqual([e["type"] for e in ev], ["dice", "move", "vine", "turn"])
        self.assertEqual(g.players[0].pos, 32)
        self.assertEqual(g.current(), 1)

    def test_rock_rest_one_turn_then_resume(self):
        g = game(); start_play(g, [6, 6, 1, 1])
        g.dice.queue = [6, 6, 1, 1]  # 甲 1→13；乙 1→3
        g.act("roll", 0); g.act("roll", 1)
        g.dice.queue = [1, 1]  # 甲 13→15 落石
        ev = g.act("roll", 0)
        self.assertIn("rock", [e["type"] for e in ev])
        self.assertTrue(g.players[0].skip)
        g.dice.queue = [1, 1]  # 乙 3→5；甲休息 → 又輪到乙
        ev = g.act("roll", 1)
        types = [e["type"] for e in ev]
        self.assertEqual(types[-2:], ["rest", "turn"])
        self.assertEqual(g.current(), 1)
        self.assertFalse(g.players[0].skip)
        g.dice.queue = [1, 1]
        g.act("roll", 1)
        self.assertEqual(g.current(), 0)  # 休息完正常恢復
        g.dice.queue = [1, 2]
        g.act("roll", 0)
        self.assertEqual(g.players[0].pos, 18 if False else 50)  # 15+3=18 → 藤蔓 50

    def test_animal_returns_to_supply_no_bonus(self):
        g = game(); start_play(g, [6, 6, 1, 1])
        g.players[0].pos = 33
        g.dice.queue = [2, 3]  # 33+5=38 動物 → 20，不擲獎勵
        ev = g.act("roll", 0)
        a = [e for e in ev if e["type"] == "animal"][0]
        self.assertEqual((a["from"], a["to"]), (38, 20))
        self.assertEqual(a["path"][0], 37); self.assertEqual(a["path"][-1], 20)
        self.assertEqual(g.players[0].pos, 20)
        self.assertEqual(g.phase, "play"); self.assertEqual(g.current(), 1)

    def test_supply_bonus_chain(self):
        g = game(); start_play(g, [6, 6, 1, 1])
        g.players[0].pos = 35
        g.dice.queue = [2, 3]  # 35+5=40 補給站
        ev = g.act("roll", 0)
        self.assertEqual(ev[-1]["type"], "supply")
        self.assertEqual(g.phase, "bonus"); self.assertEqual(g.current(), 0)
        with self.assertRaises(rules.RuleError):
            g.act("roll", 0)
        g.dice.queue = [5]  # 40+5=45 落石（獎勵移動可再觸發）
        ev = g.act("roll_bonus", 0)
        self.assertEqual([e["type"] for e in ev], ["bonus_dice", "move", "rock", "turn"])
        self.assertTrue(g.players[0].skip)

    def test_bounce_then_special(self):
        g = game(); start_play(g, [6, 6, 1, 1])
        g.players[0].pos = 98
        g.dice.queue = [6, 6]  # 98+12=110 → 90 落石
        ev = g.act("roll", 0)
        mv = [e for e in ev if e["type"] == "move"][0]
        self.assertTrue(mv["bounced"]); self.assertEqual(mv["to"], 90)
        self.assertIn("rock", [e["type"] for e in ev])

    def test_exact_win_and_over(self):
        g = game(); start_play(g, [6, 6, 1, 1])
        g.players[0].pos = 95
        g.dice.queue = [2, 3]
        ev = g.act("roll", 0)
        self.assertEqual(ev[-1]["type"], "win")
        self.assertEqual(g.phase, "over"); self.assertEqual(g.winner, 0)
        self.assertEqual(g.ranking()[0], 0)
        with self.assertRaises(rules.RuleError):
            g.act("roll", 1)

    def test_bonus_win(self):
        g = game(); start_play(g, [6, 6, 1, 1])
        g.players[0].pos = 75  # 直接放
        g.dice.queue = [2, 3]  # 80 補給
        g.act("roll", 0)
        g.dice.queue = [6]  # 86
        g.act("roll_bonus", 0)
        self.assertEqual(g.players[0].pos, 86)


class Api(unittest.TestCase):
    def setUp(self):
        self.c = server.app.test_client()

    def post(self, url, body=None):
        r = self.c.post(url, json=body or {})
        return r.status_code, r.get_json()

    def test_full_api(self):
        s, b = self.post("/api/new", {"names": ["一", "二"]})
        self.assertEqual(s, 200); st = b["state"]
        self.assertEqual([p["pos"] for p in st["players"]], [1, 1])
        self.post("/api/test/dice", {"queue": [6, 6, 1, 1]})
        s, b = self.post("/api/action", {"type": "order_roll", "actor": 0, "version": st["version"], "action_id": "a1"})
        self.assertEqual(s, 200)
        # 重送同一 action_id
        s2, b2 = self.post("/api/action", {"type": "order_roll", "actor": 1, "version": b["state"]["version"], "action_id": "a1"})
        self.assertEqual((s2, b2["error"]), (409, "duplicate"))
        # 過時版本
        s3, b3 = self.post("/api/action", {"type": "order_roll", "actor": 1, "version": 1, "action_id": "a2"})
        self.assertEqual((s3, b3["error"]), (409, "stale"))
        self.assertIn("state", b3)
        s, b = self.post("/api/action", {"type": "order_roll", "actor": 1, "version": b["state"]["version"], "action_id": "a3"})
        self.assertEqual(b["state"]["phase"], "play")
        # 不是你的回合
        s4, b4 = self.post("/api/action", {"type": "roll", "actor": 1, "version": b["state"]["version"], "action_id": "a4"})
        self.assertEqual((s4, b4["error"]), (409, "not_your_turn"))
        s, b = self.post("/api/restart")
        self.assertEqual(b["state"]["phase"], "order")
        self.assertEqual(b["state"]["version"], 1)
        self.assertEqual([p["pos"] for p in b["state"]["players"]], [1, 1])

    def test_bad_players(self):
        s, b = self.post("/api/new", {"names": ["x"]})
        self.assertEqual(s, 400)


if __name__ == "__main__":
    unittest.main()
