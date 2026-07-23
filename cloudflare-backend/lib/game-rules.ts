export type TeamKey = "village" | "werewolves" | "third_party" | "lovers";

export type RoleKey =
  | "villager" | "seer" | "witch" | "guard" | "elder" | "hunter"
  | "cupid" | "half_wolf" | "cultist" | "shadow" | "knight" | "mute_wizard"
  | "gravedigger" | "wild_child" | "sick" | "judge" | "butcher"
  | "werewolf" | "wicked_wolf" | "traitor" | "wolf_cub" | "alpha_wolf"
  | "fool" | "vampire" | "piper";

export type PhaseKey =
  | "lobby" | "night_roles" | "day_discussion" | "day_knight"
  | "day_vote" | "day_after_vote" | "finished";

export type WinnerKey = TeamKey | "vampire" | "piper" | "fool";

export type RoleInfo = {
  name: string;
  team: TeamKey;
  icon: string;
  image: string;
  max: number;
  timing: string;
  description: string;
};

export const ROLE_INFO: Record<RoleKey, RoleInfo> = {
  villager: { name: "Dân Làng", team: "village", icon: "🏡", image: "villager.webp", max: 2, timing: "Ban ngày", description: "Không có kỹ năng đặc biệt. Thảo luận và bỏ phiếu treo cổ." },
  seer: { name: "Tiên Tri", team: "village", icon: "🔮", image: "tien_tri.webp", max: 1, timing: "Ban đêm", description: "Mỗi đêm soi đúng 1 người. Kẻ Phản Bội và Ma Cà Rồng không hiện là Sói." },
  witch: { name: "Phù Thủy", team: "village", icon: "🧪", image: "phu_thuy.webp", max: 1, timing: "Cuối đêm", description: "Sau Sói và Ma Cà Rồng, thấy toàn bộ người có thể cứu. Một bình cứu và một bình độc; mỗi bình dùng đúng 1 lần." },
  guard: { name: "Bảo Vệ", team: "village", icon: "🛡️", image: "bao_ve.webp", max: 1, timing: "Ban đêm", description: "Tạo khiên chặn một lượt giết trong đêm, kể cả chết thay hoặc kéo theo. Không bảo vệ cùng người hai đêm liên tiếp." },
  elder: { name: "Già Làng", team: "village", icon: "♜", image: "gia_lang.webp", max: 1, timing: "Bị động", description: "Có 2 mạng. Mỗi lần đáng lẽ chết sẽ mất 1 mạng." },
  hunter: { name: "Thợ Săn", team: "village", icon: "🏹", image: "tho_san.webp", max: 1, timing: "Ban đêm", description: "Mỗi đêm chọn mục tiêu. Nếu chết vì bất kỳ lý do gì, mục tiêu hiện tại chết theo." },
  cupid: { name: "Cupid", team: "village", icon: "💘", image: "cupid.webp", max: 1, timing: "Đêm đầu", description: "Ghép 2 người thành cặp. Khác phe sẽ chuyển thành Phe Tình Nhân; một người chết, người kia chết theo." },
  half_wolf: { name: "Bán Sói", team: "village", icon: "◐", image: "ban_soi.webp", max: 1, timing: "Bị động", description: "Bị Sói cắn sẽ không chết mà chuyển sang phe Ma Sói." },
  cultist: { name: "Cổ Hoặc Sư", team: "village", icon: "🪬", image: "co_hoac_su.webp", max: 1, timing: "Ban đêm", description: "Chọn người chết thay nếu mình bị giết trong đêm. Không chặn được Sói Độc Ác; không chọn trùng hai đêm liên tiếp." },
  shadow: { name: "Ảnh Tử", team: "village", icon: "◑", image: "anh_tu.webp", max: 1, timing: "Đêm đầu", description: "Chọn hình mẫu. Khi người đó chết, nhận vai trò và phe của họ." },
  knight: { name: "Kỵ Sỹ", team: "village", icon: "⚔️", image: "ky_sy.webp", max: 1, timing: "Cuối buổi sáng", description: "Có 2 lần thách đấu. Chọn đúng Sói thì Sói chết, chọn sai Kỵ Sỹ chết. Sau lần đầu phải dùng lần hai vào sáng kế tiếp." },
  mute_wizard: { name: "Pháp Sư Câm", team: "village", icon: "🤫", image: "phap_su_cam.webp", max: 1, timing: "Ban đêm", description: "Chọn 1 người bị câm vào sáng hôm sau; không chọn trùng hai đêm liên tiếp." },
  gravedigger: { name: "Kẻ Gác Mộ", team: "village", icon: "🪦", image: "ke_gac_mo.webp", max: 1, timing: "Sau treo cổ", description: "Có thể xem vai thật của người vừa bị treo cổ, tối đa 2 lần." },
  wild_child: { name: "Con Hoang", team: "village", icon: "🐾", image: "con_hoang.webp", max: 1, timing: "Đêm đầu", description: "Chọn hình mẫu. Khi hình mẫu chết, chuyển sang phe Ma Sói." },
  sick: { name: "Người Bệnh", team: "village", icon: "☣", image: "nguoi_benh.webp", max: 1, timing: "Bị động", description: "Nếu bị Sói hoặc Ma Cà Rồng giết, thế lực đó không được giết vào đêm kế tiếp." },
  judge: { name: "Thẩm Phán", team: "village", icon: "⚖️", image: "tham_phan.webp", max: 1, timing: "Ban đêm", description: "Một lần trong ván, buộc làng treo cổ 2 người vào sáng hôm sau." },
  butcher: { name: "Đồ Tể", team: "village", icon: "🪓", image: "do_te.webp", max: 1, timing: "Khi bị treo cổ", description: "Khi bị treo cổ, chọn 1 người chết cùng." },
  werewolf: { name: "Sói", team: "werewolves", icon: "🐺", image: "werewolf.webp", max: 2, timing: "Ban đêm", description: "Cùng phe Ma Sói biểu quyết một người để cắn." },
  wicked_wolf: { name: "Sói Độc Ác", team: "werewolves", icon: "🔥", image: "soi_doc_ac.webp", max: 1, timing: "Ban đêm", description: "Một lần cường hóa vết cắn: không thể bảo vệ hay chết thay, nhưng không giết được Ma Cà Rồng." },
  traitor: { name: "Kẻ Phản Bội", team: "werewolves", icon: "🗡️", image: "ke_phan_boi.webp", max: 1, timing: "Đêm đầu", description: "Biết đàn Sói nhưng không tham gia cắn và không bị Tiên Tri soi ra là Sói." },
  wolf_cub: { name: "Sói Con", team: "werewolves", icon: "🐾", image: "soi_con.webp", max: 1, timing: "Bị động", description: "Nếu chết, đêm kế tiếp phe Ma Sói được cắn 2 người." },
  alpha_wolf: { name: "Sói Đầu Đàn", team: "werewolves", icon: "♛", image: "soi_dau_dan.webp", max: 1, timing: "Ban đêm", description: "Quyết định mục tiêu khi đàn Sói không thống nhất." },
  fool: { name: "Kẻ Ngốc", team: "third_party", icon: "🃏", image: "ke_ngoc.webp", max: 1, timing: "Ban ngày", description: "Chỉ thắng khi chính mình bị làng bỏ phiếu treo cổ." },
  vampire: { name: "Ma Cà Rồng", team: "third_party", icon: "🧛", image: "ma_ca_rong.webp", max: 1, timing: "Ban đêm", description: "Giết 1 người mỗi đêm; miễn nhiễm tấn công ban đêm trừ bình độc. Thắng khi bàn còn đúng 3 người tính cả mình." },
  piper: { name: "Kẻ Thổi Sáo", team: "third_party", icon: "🎶", image: "ke_thoi_sao.webp", max: 1, timing: "Ban đêm", description: "Mê hoặc 1 người mỗi đêm. Thắng khi tất cả người sống khác đều đã bị mê hoặc." },
};

export const ALL_ROLES = Object.keys(ROLE_INFO) as RoleKey[];
export const WOLF_KILLERS: RoleKey[] = ["werewolf", "wicked_wolf", "wolf_cub", "alpha_wolf"];

export const NIGHT_ORDER: Array<{ key: string; name: string; roles: RoleKey[]; firstNightOnly?: boolean }> = [
  { key: "cupid", name: "Cupid", roles: ["cupid"], firstNightOnly: true },
  { key: "shadow", name: "Ảnh Tử", roles: ["shadow"], firstNightOnly: true },
  { key: "wild_child", name: "Con Hoang", roles: ["wild_child"], firstNightOnly: true },
  { key: "traitor", name: "Kẻ Phản Bội", roles: ["traitor"], firstNightOnly: true },
  { key: "guard", name: "Bảo Vệ", roles: ["guard"] },
  { key: "mute_wizard", name: "Pháp Sư Câm", roles: ["mute_wizard"] },
  { key: "cultist", name: "Cổ Hoặc Sư", roles: ["cultist"] },
  { key: "hunter", name: "Thợ Săn", roles: ["hunter"] },
  { key: "judge", name: "Thẩm Phán", roles: ["judge"] },
  { key: "seer", name: "Tiên Tri", roles: ["seer"] },
  { key: "wolves", name: "Phe Ma Sói", roles: WOLF_KILLERS },
  { key: "vampire", name: "Ma Cà Rồng", roles: ["vampire"] },
  { key: "witch", name: "Phù Thủy", roles: ["witch"] },
  { key: "piper", name: "Kẻ Thổi Sáo", roles: ["piper"] },
];

export const PHASE_INFO: Record<PhaseKey, { name: string; hint: string }> = {
  lobby: { name: "Phòng chờ", hint: "Quản Trò chọn bộ bài" },
  night_roles: { name: "Ban đêm", hint: "Quản Trò gọi từng chức năng theo thứ tự" },
  day_discussion: { name: "Buổi sáng", hint: "Công bố kết quả và thảo luận" },
  day_knight: { name: "Kỵ Sỹ", hint: "Kỵ Sỹ có thể thách đấu" },
  day_vote: { name: "Treo cổ", hint: "Mỗi người sống bỏ một phiếu" },
  day_after_vote: { name: "Sau treo cổ", hint: "Giải quyết chức năng phát sinh" },
  finished: { name: "Kết thúc", hint: "Ván chơi đã phân định" },
};

export function validateDeck(deck: RoleKey[], playerCount: number): string | null {
  if (playerCount < 3 || playerCount > 27) return "Game hỗ trợ từ 3 đến 27 người chơi, không tính Quản Trò.";
  if (deck.length !== playerCount) return `Bộ bài phải có đúng ${playerCount} lá.`;
  const counts = new Map<RoleKey, number>();
  for (const role of deck) {
    if (!ROLE_INFO[role]) return "Bộ bài chứa vai không hợp lệ.";
    counts.set(role, (counts.get(role) ?? 0) + 1);
  }
  for (const [role, count] of counts) if (count > ROLE_INFO[role].max) return `${ROLE_INFO[role].name} chỉ có tối đa ${ROLE_INFO[role].max} lá.`;
  if (![...counts].some(([role]) => WOLF_KILLERS.includes(role))) return "Bộ bài cần ít nhất một Sói có thể cắn.";
  return null;
}

export function recommendedDeck(playerCount: number): RoleKey[] {
  if (playerCount < 3 || playerCount > 27) throw new Error("Số người phải từ 3 đến 27.");
  const deck: RoleKey[] = ["werewolf", "seer"];
  const add = (role: RoleKey) => { if (deck.length < playerCount) deck.push(role); };
  ["villager", "guard", "witch", "villager", "hunter", "werewolf", "cupid", "elder", "mute_wizard", "wolf_cub", "gravedigger", "half_wolf", "judge", "wicked_wolf", "cultist", "wild_child", "sick", "alpha_wolf", "shadow", "butcher", "knight", "traitor", "fool", "vampire", "piper"].forEach((r) => add(r as RoleKey));
  return deck.slice(0, playerCount);
}

export function shuffle<T>(items: T[], random = Math.random): T[] {
  const copy = [...items];
  for (let i = copy.length - 1; i > 0; i -= 1) {
    const j = Math.floor(random() * (i + 1));
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  return copy;
}

export function resolveMajority(targetIds: Array<string | null | undefined>, alphaChoice?: string | null): string | null {
  const counts = new Map<string, number>();
  for (const id of targetIds) if (id) counts.set(id, (counts.get(id) ?? 0) + 1);
  if (!counts.size) return null;
  const sorted = [...counts.entries()].sort((a, b) => b[1] - a[1]);
  const tied = sorted.filter(([, count]) => count === sorted[0][1]).map(([id]) => id);
  if (tied.length === 1) return tied[0];
  return alphaChoice && tied.includes(alphaChoice) ? alphaChoice : null;
}

/**
 * Resolve one or two collective Wolf targets without treating the order of a
 * two-target ballot as two unrelated elections. If a tied group fits all
 * remaining slots, the pack has agreed on that set even when members tapped
 * the names in a different order. Only a tie at the cut-off needs the Alpha.
 */
export function resolveWolfTargets(ballots: string[][], needed: number, alphaBallot: string[] = []): string[] {
  const counts = new Map<string, number>();
  for (const ballot of ballots) for (const id of new Set(ballot)) counts.set(id, (counts.get(id) ?? 0) + 1);
  const selected: string[] = [];
  while (selected.length < needed && counts.size) {
    const maximum = Math.max(...counts.values());
    const tied = [...counts.entries()].filter(([, count]) => count === maximum).map(([id]) => id);
    const openSlots = needed - selected.length;
    if (tied.length <= openSlots) {
      const ordered = [...tied].sort((a, b) => {
        const ai = alphaBallot.indexOf(a); const bi = alphaBallot.indexOf(b);
        if (ai >= 0 || bi >= 0) return (ai < 0 ? Number.MAX_SAFE_INTEGER : ai) - (bi < 0 ? Number.MAX_SAFE_INTEGER : bi);
        return a.localeCompare(b);
      });
      for (const id of ordered) { selected.push(id); counts.delete(id); }
      continue;
    }
    const alphaChoices = alphaBallot.filter((id) => tied.includes(id) && !selected.includes(id)).slice(0, openSlots);
    if (alphaChoices.length < openSlots) break;
    for (const id of alphaChoices) { selected.push(id); counts.delete(id); }
  }
  return selected;
}

export function isActualWolf(role: RoleKey, transformed = false): boolean {
  return WOLF_KILLERS.includes(role) || (transformed && (role === "half_wolf" || role === "wild_child"));
}

export function isSeenAsWolf(role: RoleKey, team: TeamKey): boolean {
  if (role === "traitor" || role === "vampire") return false;
  return team === "werewolves";
}

export type LivingForVictory = { id: string; role: RoleKey; team: TeamKey; charmed?: boolean; loverId?: string | null };

export function checkWinner(living: LivingForVictory[], lynchedRole?: RoleKey | null): WinnerKey | null {
  if (lynchedRole === "fool") return "fool";
  const vampire = living.find((p) => p.role === "vampire");
  if (vampire && living.length === 3) return "vampire";
  const piper = living.find((p) => p.role === "piper");
  if (piper && living.every((p) => p.id === piper.id || p.charmed)) return "piper";
  if (living.length === 2 && living[0].team === "lovers" && living[1].team === "lovers" && living[0].loverId === living[1].id) return "lovers";
  const hostile = living.filter((p) => p.team === "werewolves" || p.role === "vampire" || p.role === "piper");
  const wolves = living.filter((p) => p.team === "werewolves");
  if (!hostile.length) return "village";
  if (wolves.length && wolves.length >= living.length - wolves.length) return "werewolves";
  return null;
}

export type AttackSource = "wolf" | "wicked_wolf" | "vampire" | "witch_poison" | "day_skill" | "lynch" | "chain";

export function canWitchSaveSource(source: AttackSource): boolean {
  return source === "wolf" || source === "vampire" || source === "chain";
}

export function attackIsBlocked(input: { source: AttackSource; targetRole: RoleKey; guarded: boolean }): "guard" | "vampire" | null {
  if (input.targetRole === "vampire" && ["wolf", "wicked_wolf", "vampire", "chain"].includes(input.source)) return "vampire";
  if (input.guarded && ["wolf", "vampire", "chain"].includes(input.source)) return "guard";
  return null;
}
