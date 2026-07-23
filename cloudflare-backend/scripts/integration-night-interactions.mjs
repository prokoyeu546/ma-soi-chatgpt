import assert from "node:assert/strict";

const baseUrl = process.env.BASE_URL ?? "http://127.0.0.1:4173";

async function request(body, token, expectedStatus = 200) {
  const response = await fetch(`${baseUrl}/api/game`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      ...(token ? { authorization: `Bearer ${token}` } : {}),
    },
    body: JSON.stringify(body),
  });
  const payload = await response.json();
  assert.equal(response.status, expectedStatus, `${JSON.stringify(body)}: ${JSON.stringify(payload)}`);
  return payload;
}

async function getState(code, token) {
  const response = await fetch(`${baseUrl}/api/game?code=${code}`, {
    headers: { authorization: `Bearer ${token}` },
  });
  const payload = await response.json();
  assert.equal(response.status, 200, JSON.stringify(payload));
  return payload;
}

async function createGame(label, deck) {
  const moderator = await request({ operation: "create", name: `QT ${label}` }, undefined, 201);
  const tokensByName = new Map();
  for (let index = 1; index <= deck.length; index += 1) {
    const name = `${label}${index}`;
    const joined = await request({ operation: "join", name, code: moderator.code }, undefined, 201);
    tokensByName.set(name, joined.token);
  }
  await request({ operation: "configure_deck", deck }, moderator.token);
  await request({ operation: "start" }, moderator.token);
  const state = await getState(moderator.code, moderator.token);
  const actorsByRole = new Map(
    state.players.map((player) => [player.role, {
      ...player,
      token: tokensByName.get(player.name),
    }]),
  );
  return { ...moderator, tokensByName, actorsByRole };
}

async function advance(game) {
  await request({ operation: "advance" }, game.token);
  return getState(game.code, game.token);
}

async function act(actor, body) {
  assert.ok(actor?.token, `Không tìm thấy phiên cho vai ${actor?.role ?? "?"}`);
  return request({ operation: "action", ...body }, actor.token);
}

async function scenarioHunterAndWicked() {
  const game = await createGame("HA", [
    "wicked_wolf", "vampire", "witch", "guard", "hunter", "villager", "villager", "seer",
  ]);
  const role = (key) => game.actorsByRole.get(key);
  const villagers = (await getState(game.code, game.token)).players.filter((player) => player.role === "villager");
  const hunter = role("hunter");
  const dragged = villagers[0];
  const hiddenWickedVictim = villagers[1];
  const guard = role("guard");
  const witch = role("witch");

  let state = await getState(game.code, game.token);
  assert.equal(state.room.currentStep, "guard");
  await act(guard, { actionType: "guard", targetId: witch.id });
  state = await advance(game);

  assert.equal(state.room.currentStep, "hunter");
  await act(hunter, { actionType: "hunter", targetId: dragged.id });
  state = await advance(game);

  assert.equal(state.room.currentStep, "seer");
  await act(role("seer"), { actionType: "seer", targetId: role("vampire").id });
  state = await advance(game);

  assert.equal(state.room.currentStep, "wolves");
  await act(role("wicked_wolf"), {
    actionType: "wolves",
    targetIds: [hiddenWickedVictim.id],
    empower: true,
  });
  state = await advance(game);

  assert.equal(state.room.currentStep, "vampire");
  await act(role("vampire"), { actionType: "vampire", targetId: hunter.id });
  state = await advance(game);

  assert.equal(state.room.currentStep, "witch");
  const witchState = await getState(game.code, witch.token);
  assert.deepEqual(
    witchState.privateInfo.nightVictims.map((victim) => victim.id).sort(),
    [hunter.id, dragged.id].sort(),
    "Phù Thủy phải thấy Thợ Săn và người bị kéo trước khi quyết định cứu",
  );
  assert.ok(!witchState.privateInfo.nightVictims.some((victim) => victim.id === hiddenWickedVictim.id));
  assert.deepEqual(state.privateInfo.unsavableDeaths.map((victim) => victim.id), [hiddenWickedVictim.id]);

  const invalidSave = await fetch(`${baseUrl}/api/game`, {
    method: "POST",
    headers: { "content-type": "application/json", authorization: `Bearer ${witch.token}` },
    body: JSON.stringify({ operation: "action", actionType: "witch", saveTargetId: hiddenWickedVictim.id }),
  });
  assert.equal(invalidSave.status, 400, "Phù Thủy không được cứu mục tiêu Sói Độc Ác");

  await act(witch, { actionType: "witch", saveTargetId: hunter.id, poisonTargetId: null });
  state = await advance(game);
  const hunterAfter = state.players.find((player) => player.id === hunter.id);
  const draggedAfter = state.players.find((player) => player.id === dragged.id);
  const hiddenAfter = state.players.find((player) => player.id === hiddenWickedVictim.id);
  assert.equal(hunterAfter.alive, true, "Thợ Săn được bình cứu cứu sống");
  assert.equal(draggedAfter.alive, true, "Cứu Thợ Săn phải hủy cái chết kéo theo");
  assert.equal(hiddenAfter.alive, false, "Mục tiêu cường hóa vẫn phải chết");
  return "cứu Thợ Săn hủy kéo theo; mục tiêu Sói Độc Ác bị ẩn và không thể cứu";
}

async function scenarioCultistGuardAndHalfWolf() {
  const game = await createGame("CG", [
    "werewolf", "vampire", "witch", "guard", "cultist", "half_wolf", "villager", "seer",
  ]);
  const role = (key) => game.actorsByRole.get(key);
  const substitute = role("villager");
  const halfWolf = role("half_wolf");
  const cultist = role("cultist");
  const witch = role("witch");

  let state = await getState(game.code, game.token);
  assert.equal(state.room.currentStep, "guard");
  await act(role("guard"), { actionType: "guard", targetId: substitute.id });
  state = await advance(game);

  assert.equal(state.room.currentStep, "cultist");
  await act(cultist, { actionType: "cultist", targetId: substitute.id });
  state = await advance(game);

  assert.equal(state.room.currentStep, "seer");
  await act(role("seer"), { actionType: "seer", targetId: role("vampire").id });
  state = await advance(game);

  assert.equal(state.room.currentStep, "wolves");
  await act(role("werewolf"), { actionType: "wolves", targetIds: [halfWolf.id] });
  state = await advance(game);

  assert.equal(state.room.currentStep, "vampire");
  await act(role("vampire"), { actionType: "vampire", targetId: cultist.id });
  state = await advance(game);

  assert.equal(state.room.currentStep, "witch");
  const witchState = await getState(game.code, witch.token);
  assert.deepEqual(witchState.privateInfo.nightVictims.map((victim) => ({ id: victim.id, outcome: victim.outcome })), [
    { id: halfWolf.id, outcome: "transform" },
  ]);
  await act(witch, { actionType: "witch", saveTargetId: halfWolf.id, poisonTargetId: null });
  state = await advance(game);

  assert.ok(state.players.every((player) => player.alive), "Khiên và bình cứu phải giữ tất cả sống sót");
  const halfWolfAfter = state.players.find((player) => player.id === halfWolf.id);
  assert.equal(halfWolfAfter.state.transformed, false, "Bán Sói được cứu không được biến thành Sói");
  return "Cổ Hoặc Sư chết thay, Bảo Vệ chặn lượt giết, Bán Sói được cứu không biến đổi";
}

const results = [];
results.push(await scenarioHunterAndWicked());
results.push(await scenarioCultistGuardAndHalfWolf());
console.log(`Đã vượt qua ${results.length} kịch bản tích hợp:`);
for (const result of results) console.log(`- ${result}`);
