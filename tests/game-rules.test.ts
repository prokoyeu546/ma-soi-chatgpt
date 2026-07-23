import test from "node:test";
import assert from "node:assert/strict";
import {
  ALL_ROLES, attackIsBlocked, canWitchSaveSource, checkWinner, isActualWolf, isSeenAsWolf, NIGHT_ORDER,
  recommendedDeck, resolveMajority, resolveWolfTargets, ROLE_INFO, shuffle, validateDeck,
  type RoleKey,
} from "../lib/game-rules.ts";

test("bộ luật có đúng 25 loại vai và 27 lá tối đa", () => {
  assert.equal(ALL_ROLES.length, 25);
  assert.equal(ALL_ROLES.reduce((sum, role) => sum + ROLE_INFO[role].max, 0), 27);
});

test("gợi ý bộ bài luôn đúng số người từ 3 đến 27", () => {
  for (let count = 3; count <= 27; count += 1) {
    const deck = recommendedDeck(count);
    assert.equal(deck.length, count);
    assert.equal(validateDeck(deck, count), null);
  }
});

test("mô phỏng bàn đủ 27 người sử dụng toàn bộ 25 vai", () => {
  const deck = recommendedDeck(27);
  assert.equal(new Set(deck).size, 25);
  assert.equal(deck.filter((role) => role === "villager").length, 2);
  assert.equal(deck.filter((role) => role === "werewolf").length, 2);
  assert.equal(validateDeck(deck, 27), null);
});

test("bộ bài từ chối quá số lượng vật lý và thiếu Sói cắn", () => {
  assert.match(validateDeck(["seer", "villager", "villager"], 3) ?? "", /Sói/);
  assert.match(validateDeck(["werewolf", "werewolf", "werewolf"], 3) ?? "", /tối đa 2/);
});

test("đa số hòa được Sói Đầu Đàn phân xử", () => {
  assert.equal(resolveMajority(["a", "b"]), null);
  assert.equal(resolveMajority(["a", "b"], "b"), "b");
  assert.equal(resolveMajority(["a", "a", "b"], "b"), "a");
});

test("hai mục tiêu của Sói Con là một tập hợp, không phụ thuộc thứ tự bấm", () => {
  assert.deepEqual(resolveWolfTargets([["a", "b"], ["b", "a"]], 2).sort(), ["a", "b"]);
  assert.deepEqual(resolveWolfTargets([["a", "b"], ["a", "c"], ["a", "b"]], 2), ["a", "b"]);
  assert.deepEqual(resolveWolfTargets([["a"], ["b"]], 1), []);
  assert.deepEqual(resolveWolfTargets([["a"], ["b"]], 1, ["b"]), ["b"]);
});

test("Kỵ Sỹ nhận diện Sói theo bản chất vai, kể cả Sói thuộc phe Tình Nhân", () => {
  assert.equal(isActualWolf("werewolf"), true);
  assert.equal(isActualWolf("half_wolf", true), true);
  assert.equal(isActualWolf("wild_child", true), true);
  assert.equal(isActualWolf("traitor"), false);
  assert.equal(isActualWolf("half_wolf", false), false);
});

test("Tiên Tri không thấy Kẻ Phản Bội và Ma Cà Rồng là Sói", () => {
  assert.equal(isSeenAsWolf("traitor", "werewolves"), false);
  assert.equal(isSeenAsWolf("vampire", "third_party"), false);
  assert.equal(isSeenAsWolf("half_wolf", "werewolves"), true);
});

test("Bảo Vệ chặn Sói và Ma Cà Rồng nhưng không chặn độc hay Sói Độc Ác", () => {
  assert.equal(attackIsBlocked({ source: "wolf", targetRole: "villager", guarded: true }), "guard");
  assert.equal(attackIsBlocked({ source: "vampire", targetRole: "villager", guarded: true }), "guard");
  assert.equal(attackIsBlocked({ source: "witch_poison", targetRole: "villager", guarded: true }), null);
  assert.equal(attackIsBlocked({ source: "wicked_wolf", targetRole: "villager", guarded: true }), null);
  assert.equal(attackIsBlocked({ source: "chain", targetRole: "villager", guarded: true }), "guard");
});

test("Phù Thủy cứu được chết thay và kéo theo nhưng không thấy đòn Sói Độc Ác", () => {
  assert.equal(canWitchSaveSource("wolf"), true);
  assert.equal(canWitchSaveSource("vampire"), true);
  assert.equal(canWitchSaveSource("chain"), true);
  assert.equal(canWitchSaveSource("wicked_wolf"), false);
  assert.equal(canWitchSaveSource("witch_poison"), false);
});

test("Ma Cà Rồng miễn nhiễm tấn công ban đêm trừ bình độc", () => {
  assert.equal(attackIsBlocked({ source: "wolf", targetRole: "vampire", guarded: false }), "vampire");
  assert.equal(attackIsBlocked({ source: "wicked_wolf", targetRole: "vampire", guarded: false }), "vampire");
  assert.equal(attackIsBlocked({ source: "witch_poison", targetRole: "vampire", guarded: false }), null);
});

test("Ma Cà Rồng thắng khi bàn còn đúng 3 người", () => {
  assert.equal(checkWinner([
    { id: "v", role: "vampire", team: "third_party" },
    { id: "a", role: "villager", team: "village" },
    { id: "b", role: "seer", team: "village" },
  ]), "vampire");
});

test("Kẻ Thổi Sáo thắng khi mọi người sống khác đã bị mê hoặc", () => {
  assert.equal(checkWinner([
    { id: "p", role: "piper", team: "third_party" },
    { id: "a", role: "villager", team: "village", charmed: true },
    { id: "b", role: "seer", team: "village", charmed: true },
  ]), "piper");
});

test("cặp khác phe thắng riêng khi là hai người cuối", () => {
  assert.equal(checkWinner([
    { id: "a", role: "seer", team: "lovers", loverId: "b" },
    { id: "b", role: "werewolf", team: "lovers", loverId: "a" },
  ]), "lovers");
});

test("Kẻ Ngốc chỉ thắng bằng treo cổ", () => {
  const living = [{ id: "a", role: "villager" as RoleKey, team: "village" as const }];
  assert.equal(checkWinner(living, "fool"), "fool");
});

test("thứ tự đêm đặt cả Sói và Ma Cà Rồng trước Phù Thủy", () => {
  const keys = NIGHT_ORDER.map((step) => step.key);
  assert.deepEqual(keys.slice(0, 4), ["cupid", "shadow", "wild_child", "traitor"]);
  assert.ok(keys.indexOf("guard") < keys.indexOf("wolves"));
  assert.ok(keys.indexOf("seer") < keys.indexOf("wolves"));
  assert.ok(keys.indexOf("wolves") < keys.indexOf("vampire"));
  assert.ok(keys.indexOf("vampire") < keys.indexOf("witch"));
  assert.equal(keys.at(-1), "piper");
});

test("xáo bài không làm mất vai", () => {
  const deck: RoleKey[] = ["werewolf", "seer", "villager"];
  assert.deepEqual(shuffle(deck, () => 0.25).sort(), [...deck].sort());
});
