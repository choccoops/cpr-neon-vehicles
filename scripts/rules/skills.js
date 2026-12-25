/** Finding a Skill on someone by its English name, by Cyberpunk RED's own key, or by its translated name. */
const OR = ["Conceal/Reveal Object", "Paint/Draw/Sculpt", "Resist Torture/Drugs"];

/** Cyberpunk RED's key for a Skill: "Electronics/Security Tech" is electronicsAndSecurityTech. */
export function skillKey(name) {
  const joined = String(name ?? "").split(" ").join("");
  const key = OR.includes(name) ? joined.replaceAll("/", "Or") : name === "Language (Streetslang)" ? joined.replace(/[()]/g, "") : joined.replace(/[/&]/g, "And");
  return key.charAt(0).toLowerCase() + key.slice(1);
}

const plain = (s) => String(s ?? "").trim().toLowerCase().replace(/\s+/g, " ");

/** @param {(key: string) => string|null} translate - the localised name for a Skill key, or null */
export function findSkill(items, name, translate = () => null) {
  const wanted = new Set([plain(name), plain(translate(skillKey(name)))].filter(Boolean));
  const key = skillKey(name).toLowerCase();
  const skills = [...items].filter((i) => i.type === "skill");
  return skills.find((i) => wanted.has(plain(i.name))) ?? skills.find((i) => skillKey(i.name).toLowerCase() === key) ?? null;
}
